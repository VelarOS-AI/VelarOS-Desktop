import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

import type {
  DesktopSpaceOverview,
  WorkspaceProjectListDirectoryResult,
  WorkspaceProjectReadFileResult,
  WorkspaceProjectSearchContentResult,
  WorkspaceProjectSearchEntriesResult,
} from '@velaros/ipc'

import {
  DesktopSpaceOverviewSchema,
  ProjectListDirectoryResponseSchema,
  ProjectReadFileResponseSchema,
  ProjectSearchContentResponseSchema,
  ProjectSearchEntriesResponseSchema,
} from '../../../../packages/ipc/src/sidecarChannelSchemas'

import {
  type BootedSidecar,
  bootSidecar,
  BootTimeoutMs,
  buildSidecarBundle,
  FakeToken,
  SidecarClient,
  terminate,
} from './sidecarProcessHarness'

/**
 * project 只读域的端到端（0005 规格 §1 P3a 与裁决 1 的验收面）。
 *
 * 跑的是**真的那条链**：真进程、真 socket、真 `WorkspaceRootService` /
 * `ProjectSurfaceService` / `DirectoryListing` / `ProjectFileReader` / `SearchIndex`，
 * 以及磁盘上一棵真的临时项目树。这里没有任何替身——本域的每一层都是发版路径上那一层，
 * 所以「与产品并排一致」在这个文件里不是被断言出来的，而是被**同一段代码**保证的。
 *
 * 断言因此全部落在**可观察的产品语义**上：边界被撞到时点名（`truncated`）、越界被拒时
 * 点名（PERMISSION / VALIDATION）、未绑定的会话读不到东西。边界的**数值**刻意不断言——
 * 那些数字的权威在 `src/mods/project/main/project/` 里（`DEFAULT_DIRECTORY_LIMIT` 等），
 * 在测试里再抄一遍就是第二份真值，产品调宽上限那天红的会是这个文件而不是产品。
 */

/** 每个用例一条独立会话 id：会话状态是进程内 Map，串用会让绑定互相污染。 */
const TreeSessionId = 'sess-project-tree'
const BoundsSessionId = 'sess-project-bounds'
const RefusalSessionId = 'sess-project-refusal'
const BindingSessionId = 'sess-project-binding'

/**
 * 造一棵临时项目树。
 *
 * 形状刻意覆盖树/读/搜三条路各自的分档：
 *  - `src/` 下有嵌套目录与多个源文件（树的展开、搜索的下钻）；
 *  - 一个隐藏文件与一个 `node_modules/`（默认过滤的两档：点开头、重型目录）；
 *  - 一个二进制文件（`isLikelyTextFile` 拒读的那档）；
 *  - 一个指向根外的符号链接（路径逃逸的那档）。
 */
function createProjectFixture(outsideTarget: string): string {
  const projectRoot = mkdtempSync(join(tmpdir(), 'velaros-sidecar-project-'))

  mkdirSync(join(projectRoot, 'src/deep'), { recursive: true })
  mkdirSync(join(projectRoot, 'node_modules/left-pad'), { recursive: true })

  writeFileSync(join(projectRoot, 'README.md'), '# fixture\n\nneedle in the readme\n', 'utf8')
  writeFileSync(join(projectRoot, 'package.json'), '{ "name": "fixture" }\n', 'utf8')
  writeFileSync(join(projectRoot, '.hidden-note'), 'needle hidden\n', 'utf8')
  writeFileSync(join(projectRoot, 'src/index.ts'), 'export const needle = 1\n', 'utf8')
  writeFileSync(join(projectRoot, 'src/other.ts'), 'export const other = 2\n', 'utf8')
  writeFileSync(join(projectRoot, 'src/deep/nested.ts'), 'export const nested = needle\n', 'utf8')
  writeFileSync(join(projectRoot, 'node_modules/left-pad/index.js'), 'needle in a haystack\n', 'utf8')
  // 前 512 字节里带 NUL：`isLikelyTextFile` 判定二进制的那一档。
  writeFileSync(join(projectRoot, 'blob.bin'), Buffer.from([0, 1, 2, 3, 0, 255, 7]))
  symlinkSync(outsideTarget, join(projectRoot, 'escape-link'))

  return projectRoot
}

/** 造一个项目根之外的目录，供符号链接与 `..` 两条逃逸路指过去。 */
function createOutsideDirectory(): string {
  const outside = mkdtempSync(join(tmpdir(), 'velaros-sidecar-outside-'))
  writeFileSync(join(outside, 'secret.txt'), 'must never be readable through the project\n', 'utf8')
  return outside
}

/** 把一个项目根绑上会话——壳打开项目时走的正是这条通道。 */
async function bindProject(
  client: SidecarClient,
  sessionId: string,
  projectRoot: string
): Promise<DesktopSpaceOverview> {
  const raw = await client.requestOk(`bind-${sessionId}`, 'project:add-root', {
    path: projectRoot,
    sessionId,
  })
  const parsed = DesktopSpaceOverviewSchema.safeParse(raw)
  assert.equal(parsed.success, true, `绑定响应不合契约：${JSON.stringify(raw)}`)
  return parsed.data as DesktopSpaceOverview
}

/** 解析一条已校验的响应；不合契约当场抛（消息里带服务端答的原样）。 */
function parseOk<TValue>(
  schema: { safeParse: (value: unknown) => { success: boolean; data?: unknown } },
  raw: unknown,
  description: string
): TValue {
  const parsed = schema.safeParse(raw)
  assert.equal(parsed.success, true, `${description}不合契约：${JSON.stringify(raw)}`)
  return parsed.data as TValue
}

/** 收敛并清掉临时数据根与项目树。 */
async function shutdown(sidecar: BootedSidecar, ...directories: string[]): Promise<void> {
  if (sidecar.child.exitCode === null) await terminate(sidecar.child)
  for (const directory of [sidecar.dataRoot, ...directories])
    rmSync(directory, { force: true, recursive: true })
}

test(
  '树 / 有界读 / 双搜索在真项目上往返，且默认过滤与产品同解',
  { timeout: BootTimeoutMs },
  async () => {
    buildSidecarBundle()
    const outside = createOutsideDirectory()
    const projectRoot = createProjectFixture(outside)
    const sidecar = await bootSidecar()

    try {
      const client = await SidecarClient.connect(sidecar.port, FakeToken)
      try {
        const overview = await bindProject(client, TreeSessionId, projectRoot)
        assert.equal(
          overview.activeProjectRoot,
          resolve(projectRoot),
          'add-root 默认即激活，overview 必须当场答出活动项目根'
        )
        assert.deepEqual(
          overview.providers,
          [],
          'headless 宿主没有桌面集成，这一格必须是空数组（诚实缺席，不是未实现）'
        )
        assert.equal(overview.browserSiteContext, null, 'browser 域未点亮，站点上下文恒 null')

        // 1. 树：根目录一层。
        const rootListing = parseOk<WorkspaceProjectListDirectoryResult>(
          ProjectListDirectoryResponseSchema,
          await client.requestOk('tree-root', 'project:list-directory', {
            projectRoot,
            sessionId: TreeSessionId,
          }),
          '目录列表'
        )
        const rootNames = rootListing.entries.map((entry) => entry.name)
        assert.ok(rootNames.includes('src'), `根目录应当列出 src：${JSON.stringify(rootNames)}`)
        assert.ok(rootNames.includes('README.md'), '根目录应当列出 README.md')
        assert.ok(
          !rootNames.includes('.hidden-note'),
          `includeHidden 缺省为假时不列点开头条目：${JSON.stringify(rootNames)}`
        )
        assert.equal(rootListing.truncated, false, '样本远小于默认 limit，不应报截断')
        // 目录在前、同类按名排序——壳的树直接用这个顺序渲染。
        const directoryCount = rootListing.entries.filter(
          (entry) => entry.type === 'directory'
        ).length
        assert.deepEqual(
          rootListing.entries.slice(0, directoryCount).map((entry) => entry.type),
          Array.from({ length: directoryCount }, () => 'directory'),
          '目录必须排在文件之前'
        )
        const srcEntry = rootListing.entries.find((entry) => entry.name === 'src')
        assert.equal(srcEntry?.hasChildren, true, 'src 有子项，树才知道它可以展开')

        // 隐藏项在 includeHidden 下必须出现——否则「默认不列」就成了「读不到」。
        const hiddenListing = parseOk<WorkspaceProjectListDirectoryResult>(
          ProjectListDirectoryResponseSchema,
          await client.requestOk('tree-hidden', 'project:list-directory', {
            includeHidden: true,
            projectRoot,
            sessionId: TreeSessionId,
          }),
          '带隐藏项的目录列表'
        )
        assert.ok(
          hiddenListing.entries.some((entry) => entry.name === '.hidden-note'),
          'includeHidden 为真时必须列出点开头条目'
        )

        // 2. 有界读：一个文本文件。
        const file = parseOk<WorkspaceProjectReadFileResult>(
          ProjectReadFileResponseSchema,
          await client.requestOk('read-index', 'project:read-file', {
            path: 'src/index.ts',
            projectRoot,
            sessionId: TreeSessionId,
          }),
          '文件读取'
        )
        assert.equal(file.content, 'export const needle = 1\n')
        assert.equal(file.truncated, false, '未撞到上限时不应报截断')
        assert.equal(file.path, 'src/index.ts', '回吐的是项目内相对路径，不是绝对路径')
        assert.ok(file.size > 0 && file.modifiedAt > 0, 'metadata 必须是真的 stat 结果')

        // 3. 条目搜索：按名字找。
        const entries = parseOk<WorkspaceProjectSearchEntriesResult>(
          ProjectSearchEntriesResponseSchema,
          await client.requestOk('search-entries', 'project:search-entries', {
            projectRoot,
            query: 'nested',
            sessionId: TreeSessionId,
          }),
          '条目搜索'
        )
        assert.deepEqual(
          entries.entries.map((entry) => entry.path),
          ['src/deep/nested.ts'],
          '条目搜索应当下钻到嵌套目录并只命中同名文件'
        )

        // 4. 内容搜索：按正文找。
        const matches = parseOk<WorkspaceProjectSearchContentResult>(
          ProjectSearchContentResponseSchema,
          await client.requestOk('search-content', 'project:search-content', {
            projectRoot,
            query: 'needle',
            sessionId: TreeSessionId,
          }),
          '内容搜索'
        )
        const matchedPaths = matches.matches.map((match) => match.path)
        assert.ok(matchedPaths.includes('README.md'), `正文命中应含 README.md：${matchedPaths}`)
        assert.ok(matchedPaths.includes('src/index.ts'), '正文命中应含 src/index.ts')
        assert.ok(
          !matchedPaths.some((path) => path.startsWith('node_modules/')),
          `重型目录默认不参与搜索：${JSON.stringify(matchedPaths)}`
        )
        assert.ok(
          !matchedPaths.includes('.hidden-note'),
          '隐藏项默认不参与搜索（与树的默认同解）'
        )
        const readmeMatch = matches.matches.find((match) => match.path === 'README.md')
        assert.ok(readmeMatch && readmeMatch.line > 0 && readmeMatch.column > 0)
        assert.match(readmeMatch.excerpt, /needle/u, '摘录必须真的含查询词')

        // 空查询是「还没输入」，不是失败。
        const empty = parseOk<WorkspaceProjectSearchEntriesResult>(
          ProjectSearchEntriesResponseSchema,
          await client.requestOk('search-empty', 'project:search-entries', {
            projectRoot,
            query: '   ',
            sessionId: TreeSessionId,
          }),
          '空查询搜索'
        )
        assert.deepEqual(empty.entries, [], '空查询答空结果集')
        assert.equal(empty.query, '', '空查询回吐归一化后的空串')
      } finally {
        client.close()
      }
    } finally {
      await shutdown(sidecar, projectRoot, outside)
    }
  }
)

test('有界性可观察：撞到边界时按名报出，而不是静默给全量', { timeout: BootTimeoutMs }, async () => {
  buildSidecarBundle()
  const outside = createOutsideDirectory()
  const projectRoot = createProjectFixture(outside)
  const sidecar = await bootSidecar()

  try {
    const client = await SidecarClient.connect(sidecar.port, FakeToken)
    try {
      await bindProject(client, BoundsSessionId, projectRoot)

      // 1. 目录条数上限：请求 1 条，样本远多于 1 条 → truncated。
      const listing = parseOk<WorkspaceProjectListDirectoryResult>(
        ProjectListDirectoryResponseSchema,
        await client.requestOk('bounds-tree', 'project:list-directory', {
          limit: 1,
          projectRoot,
          sessionId: BoundsSessionId,
        }),
        '有界目录列表'
      )
      assert.equal(listing.entries.length, 1, 'limit 必须真的夹住返回条数')
      assert.equal(listing.truncated, true, '被夹住时必须报 truncated，壳才知道还有更多')

      // 2. 文件字符上限：`size` / `totalLines` 仍描述整个文件，`content` 只有前 n 个字符。
      const file = parseOk<WorkspaceProjectReadFileResult>(
        ProjectReadFileResponseSchema,
        await client.requestOk('bounds-read', 'project:read-file', {
          maxChars: 6,
          path: 'src/index.ts',
          projectRoot,
          sessionId: BoundsSessionId,
        }),
        '有界文件读取'
      )
      assert.equal(file.content, 'export', 'maxChars 必须真的截断正文')
      assert.equal(file.truncated, true, '截断必须报出来')
      assert.ok(
        file.size > file.content.length,
        'size 描述的是整个文件，截断后必然大于已返回的正文长度'
      )

      // 3. 内容搜索条数上限。
      const matches = parseOk<WorkspaceProjectSearchContentResult>(
        ProjectSearchContentResponseSchema,
        await client.requestOk('bounds-search', 'project:search-content', {
          limit: 1,
          projectRoot,
          query: 'needle',
          sessionId: BoundsSessionId,
        }),
        '有界内容搜索'
      )
      assert.equal(matches.matches.length, 1, 'limit 必须真的夹住匹配条数')
      assert.equal(matches.truncated, true, '被夹住时必须报 truncated')

      // 4. 二进制文件按「不可预览」具名拒绝，而不是回一串乱码。
      const binary = await client.request('bounds-binary', 'project:read-file', {
        path: 'blob.bin',
        projectRoot,
        sessionId: BoundsSessionId,
      })
      assert.equal(binary.ok, false, '二进制文件必须被拒绝而不是当文本回吐')
      assert.match(JSON.stringify(binary.error), /VALIDATION/u, '拒绝码必须是 VALIDATION')

      // 5. 读目标是目录同样具名拒绝（读与树是两个动词，不互相兜底）。
      const directoryAsFile = await client.request('bounds-dir-as-file', 'project:read-file', {
        path: 'src',
        projectRoot,
        sessionId: BoundsSessionId,
      })
      assert.equal(directoryAsFile.ok, false, '把目录当文件读必须被拒绝')
      assert.match(JSON.stringify(directoryAsFile.error), /VALIDATION/u)
    } finally {
      client.close()
    }
  } finally {
    await shutdown(sidecar, projectRoot, outside)
  }
})

test('fail-closed：越出项目根与未绑定会话都被具名拒绝', { timeout: BootTimeoutMs }, async () => {
  buildSidecarBundle()
  const outside = createOutsideDirectory()
  const projectRoot = createProjectFixture(outside)
  const sidecar = await bootSidecar()

  try {
    const client = await SidecarClient.connect(sidecar.port, FakeToken)
    try {
      await bindProject(client, RefusalSessionId, projectRoot)

      // 1. `..` 逃逸：解析后落在根外，PERMISSION 拒。
      const traversal = await client.request('refuse-traversal', 'project:read-file', {
        path: '../',
        projectRoot,
        sessionId: RefusalSessionId,
      })
      assert.equal(traversal.ok, false, '`..` 逃逸必须被拒绝')
      assert.match(JSON.stringify(traversal.error), /PERMISSION/u, '逃逸拒绝码必须是 PERMISSION')

      // 2. 绝对路径逃逸：直接点名根外的文件。
      const absolute = await client.request('refuse-absolute', 'project:read-file', {
        path: join(outside, 'secret.txt'),
        projectRoot,
        sessionId: RefusalSessionId,
      })
      assert.equal(absolute.ok, false, '根外绝对路径必须被拒绝')
      assert.match(JSON.stringify(absolute.error), /PERMISSION/u)

      // 3. 符号链接逃逸：路径本身在根内，realpath 之后在根外。两道判定缺一不可。
      const symlinked = await client.request('refuse-symlink', 'project:read-file', {
        path: 'escape-link/secret.txt',
        projectRoot,
        sessionId: RefusalSessionId,
      })
      assert.equal(symlinked.ok, false, '指向根外的符号链接必须被拒绝')

      // 4. 未绑定的会话：项目根存在、路径合法，但这个会话没被授权过。
      const unbound = await client.request('refuse-unbound', 'project:list-directory', {
        projectRoot,
        sessionId: 'sess-never-bound',
      })
      assert.equal(unbound.ok, false, '未绑定会话必须读不到任何项目')
      assert.match(
        JSON.stringify(unbound.error),
        /PERMISSION/u,
        '未授权拒绝码必须是 PERMISSION（与产品的 assertAuthorizedProject 同解）'
      )

      // 5. 会话 id 缺席在 wire 上就被拒——sidecar 没有窗口可以回落，不许替壳编一个会话。
      const noSession = await client.request('refuse-no-session', 'project:list-directory', {
        projectRoot,
      })
      assert.equal(noSession.ok, false, '缺 sessionId 的请求必须在传输层被拒')
      assert.match(JSON.stringify(noSession.error), /VALIDATION/u, '缺格必须是 VALIDATION')

      // 6. 变更事务面（裁决 1 的「后置」那一半）确实还不可达。
      const unlitWrite = await client.request('refuse-unlit-write', 'project:rollback-file-change', {
        changeId: 'anything',
        sessionId: RefusalSessionId,
      })
      assert.equal(unlitWrite.ok, false, '写入面在本波次必须整条不可达')
      assert.match(
        JSON.stringify(unlitWrite.error),
        /project:rollback-file-change/u,
        '未点亮的通道要点名自己，而不是含糊地报一个通用错误'
      )
    } finally {
      client.close()
    }
  } finally {
    await shutdown(sidecar, projectRoot, outside)
  }
})

test('绑定面：add / set-active / remove 逐步改写会话的项目视图', { timeout: BootTimeoutMs }, async () => {
  buildSidecarBundle()
  const outside = createOutsideDirectory()
  const firstRoot = createProjectFixture(outside)
  const secondRoot = createProjectFixture(outside)
  const sidecar = await bootSidecar()

  try {
    const client = await SidecarClient.connect(sidecar.port, FakeToken)
    try {
      // 全新会话：什么都没绑，overview 必须是干净的空。
      const initial = parseOk<DesktopSpaceOverview>(
        DesktopSpaceOverviewSchema,
        await client.requestOk('bind-initial', 'desktop:get-space-overview', {
          sessionId: BindingSessionId,
        }),
        '初始 overview'
      )
      assert.deepEqual(initial.projectRoots, [], '新会话没有项目根')
      assert.equal(initial.activeProjectRoot, null, '新会话没有活动项目根')

      // 加第一个根：默认即激活。
      const afterFirst = await bindProject(client, BindingSessionId, firstRoot)
      assert.equal(afterFirst.activeProjectRoot, resolve(firstRoot))
      assert.deepEqual(
        afterFirst.projectRoots.map((entry) => entry.path),
        [resolve(firstRoot)]
      )
      assert.equal(afterFirst.projectRoots[0]?.active, true)
      assert.equal(afterFirst.projectRoots[0]?.exists, true)

      // 加第二个根但**不激活**：登记进列表，活动根不动。
      const afterSecond = parseOk<DesktopSpaceOverview>(
        DesktopSpaceOverviewSchema,
        await client.requestOk('bind-second', 'project:add-root', {
          activate: false,
          path: secondRoot,
          sessionId: BindingSessionId,
        }),
        'activate:false 的绑定'
      )
      assert.equal(
        afterSecond.activeProjectRoot,
        resolve(firstRoot),
        'activate:false 不许抢占当前活动工作区'
      )
      assert.equal(afterSecond.projectRoots.length, 2)

      // 切活动根。
      const afterSwitch = parseOk<DesktopSpaceOverview>(
        DesktopSpaceOverviewSchema,
        await client.requestOk('bind-switch', 'project:set-active-root', {
          path: secondRoot,
          scope: 'project',
          sessionId: BindingSessionId,
        }),
        '切活动根'
      )
      assert.equal(afterSwitch.activeProjectRoot, resolve(secondRoot))

      // 绑定是读取的前提：两个根现在都读得到。
      for (const root of [firstRoot, secondRoot]) {
        const listing = await client.request('bind-read', 'project:list-directory', {
          projectRoot: root,
          sessionId: BindingSessionId,
        })
        assert.equal(listing.ok, true, `已绑定的根必须读得到：${root}`)
      }

      // 移除活动根：活动位回落到剩下那个，且被移除的根当场读不到了。
      const afterRemove = parseOk<DesktopSpaceOverview>(
        DesktopSpaceOverviewSchema,
        await client.requestOk('bind-remove', 'project:remove-root', {
          path: secondRoot,
          sessionId: BindingSessionId,
        }),
        '移除活动根'
      )
      assert.deepEqual(
        afterRemove.projectRoots.map((entry) => entry.path),
        [resolve(firstRoot)]
      )
      assert.equal(
        afterRemove.activeProjectRoot,
        resolve(firstRoot),
        '移除活动根后必须回落到剩下的项目根，而不是留一个悬空的活动位'
      )
      const revoked = await client.request('bind-revoked', 'project:list-directory', {
        projectRoot: secondRoot,
        sessionId: BindingSessionId,
      })
      assert.equal(revoked.ok, false, '解绑之后必须当场读不到——授权是活的，不是一次性的')
      assert.match(JSON.stringify(revoked.error), /PERMISSION/u)

      // 移除最后一个根 = 关掉项目：活动位回到 null，overview 与新会话同形。
      const afterLast = parseOk<DesktopSpaceOverview>(
        DesktopSpaceOverviewSchema,
        await client.requestOk('bind-remove-last', 'project:remove-root', {
          path: firstRoot,
          sessionId: BindingSessionId,
        }),
        '移除最后一个根'
      )
      assert.deepEqual(afterLast.projectRoots, [])
      assert.equal(afterLast.activeProjectRoot, null)

      // 会话之间互不可见：别的会话绑过的根，这个会话读不到。
      const otherSession = await client.request('bind-cross-session', 'project:list-directory', {
        projectRoot: firstRoot,
        sessionId: 'sess-someone-else',
      })
      assert.equal(otherSession.ok, false, '绑定是按会话的，不是按进程的')
    } finally {
      client.close()
    }
  } finally {
    await shutdown(sidecar, firstRoot, secondRoot, outside)
  }
})
