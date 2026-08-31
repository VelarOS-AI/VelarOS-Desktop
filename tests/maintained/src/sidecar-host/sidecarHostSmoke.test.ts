import assert from 'node:assert/strict'
import { existsSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'

import { spawn } from 'node:child_process'

import { WebSocket } from 'ws'

import {
  ChatLoadAllSessionStatesResponseSchema,
  ChatLoadFolderRegistryResponseSchema,
  ConfigGetResponseSchema,
  DesktopSpaceOverviewSchema,
} from '../../../../packages/ipc/src/sidecarChannelSchemas'

import {
  bootSidecar,
  BootTimeoutMs,
  buildSidecarBundle,
  BundlePath,
  FakeToken,
  NodeExecutable,
  RepositoryRoot,
  RequestTimeoutMs,
  SidecarClient,
  terminate,
} from './sidecarProcessHarness'

/**
 * headless sidecar-host 的进程级冒烟（0002 规格 §5 W2a 的验收项）。
 *
 * 「裸起进程、握手、调通道」这三件事在单元测试里都测不到——它们要的正是那些只在真进程里
 * 才存在的东西：裸 Node（没有 Electron 可 import）、真的 socket、真的数据根、真的 SIGTERM。
 * 所以这个文件全程 spawn 子进程，不 stub 任何一层。
 *
 * 用一次性临时数据根，因此本测试与开发机上正在跑的 Desktop 抢不到同一把数据根锁。
 *
 * chat 执行域（P2a-1）的端到端在 `sidecarChatExecution.test.ts`，project 只读域（P3a-1）的
 * 在 `sidecarProjectRead.test.ts`；本文件只管**基座**：产物能在裸 Node 上加载、握手对不上
 * 就关、只读通道答得出东西、每个已点亮的域都在通道表里、SIGTERM 干净收敛。
 */

/** 禁用模块清单；与 `buildSidecarHost.mjs` 的 `ForbiddenRuntimeSpecifiers` 同集。 */
const ForbiddenRuntimeSpecifiers = [
  'electron',
  'electron-store',
  'better-sqlite3',
  '@electron-toolkit/typed-ipc/main',
]

/**
 * 一条**确定没被点亮**的通道。
 *
 * 曾经用的是 `chat:send`，它在 P2a-1 已经点亮。这里换成跨会话搜索：它要
 * `SessionSearchService` 与检索索引，属于后续波次；一旦哪天它也点亮了，这条断言会红，
 * 而红的修法就是再换一条——那正是「未点亮通道具名拒绝」这条性质该有的维护方式。
 */
const UnlitChannel = 'chat:search-sessions'

/** 用错 token 连一次；服务端必须不作答直接关。 */
function expectTokenRefusal(port: number): Promise<void> {
  return new Promise((resolveRefusal, rejectRefusal) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}`)
    const timer = setTimeout(() => {
      socket.close()
      rejectRefusal(new Error('服务端既没应答也没关闭错误 token 的连接。'))
    }, RequestTimeoutMs)
    timer.unref()

    socket.once('open', () =>
      socket.send(JSON.stringify({ velar: 'service-hello', token: 'f'.repeat(32) }))
    )
    socket.once('message', (raw: Buffer) => {
      clearTimeout(timer)
      socket.close()
      rejectRefusal(new Error(`服务端回答了错误 token 的连接：${raw.toString()}`))
    })
    socket.once('close', () => {
      clearTimeout(timer)
      resolveRefusal()
    })
  })
}

test('sidecar bundle 在裸 Node 上加载完整模块图并具名拒绝缺失环境变量', { timeout: BootTimeoutMs }, () => {
  buildSidecarBundle()
  assert.ok(existsSync(BundlePath), 'build:sidecar 必须产出 build/sidecar-host/main.js')

  const bundleSource = readFileSync(BundlePath, 'utf8')
  for (const forbidden of ForbiddenRuntimeSpecifiers) {
    // 转义集与 `buildSidecarHost.mjs` 的同一份：只转义正则元字符。`@` 与 `-` 不是元字符，
    // 在 `u` 模式下反而不能转义（`\@` 是非法身份转义）。
    const quoted = forbidden.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    assert.doesNotMatch(
      bundleSource,
      new RegExp(`(?:from\\s*|require\\s*\\(\\s*|import\\s*\\(\\s*)['"]${quoted}['"]`, 'u'),
      `bundle 里仍有对 ${forbidden} 的运行期解析，它在裸 Node 上跑不起来`
    )
  }

  // 真正的证明是「跑一次」：环境变量校验在入口最前面，能走到它就说明整张模块图
  // （storage / config / chat 只读 / chat 执行 / model 配置面全在内）已经在没有
  // Electron 的 Node 上加载完毕。
  const started = spawn(NodeExecutable, [BundlePath], {
    cwd: RepositoryRoot,
    env: { ...process.env, VELAROS_DATA_ROOT: '', VELAR_SERVICE_ENDPOINT: '', VELAR_SERVICE_TOKEN: '' },
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  const chunks: string[] = []
  started.stdout?.on('data', (chunk: Buffer) => chunks.push(chunk.toString()))
  started.stderr?.on('data', (chunk: Buffer) => chunks.push(chunk.toString()))

  return new Promise<void>((resolveRun) => {
    started.once('exit', (code) => {
      const output = chunks.join('')
      assert.equal(code, 1, `缺环境变量时应以 1 退出，实际 ${String(code)}：\n${output}`)
      assert.match(output, /VELAROS_DATA_ROOT/u, '拒绝消息必须点名缺失的变量')
      resolveRun()
    })
  })
})

test('sidecar 走完语言握手、服务只读通道、拒绝错误 token 并干净收敛', { timeout: BootTimeoutMs }, async () => {
  buildSidecarBundle()
  const sidecar = await bootSidecar()

  try {
    await expectTokenRefusal(sidecar.port)

    const client = await SidecarClient.connect(sidecar.port, FakeToken)
    try {
      const version = await client.request('smoke-version', 'app:get-version')
      assert.equal(version.ok, true, `app:get-version 失败：${JSON.stringify(version)}`)
      assert.equal(typeof version.result, 'string')

      const config = await client.request('smoke-config', 'config:get', 'system')
      assert.equal(config.ok, true, `config:get 失败：${JSON.stringify(config)}`)
      assert.equal(ConfigGetResponseSchema.safeParse(config.result).success, true)

      const sessions = await client.request('smoke-sessions', 'chat:load-all-session-states')
      assert.equal(sessions.ok, true, `会话列表失败：${JSON.stringify(sessions)}`)
      const parsedSessions = ChatLoadAllSessionStatesResponseSchema.safeParse(sessions.result)
      assert.equal(parsedSessions.success, true)
      assert.deepEqual(sessions.result, [], '全新数据根上会话列表必须是空数组')

      const folders = await client.request('smoke-folders', 'chat:load-folder-registry')
      assert.equal(folders.ok, true, `folder 注册表失败：${JSON.stringify(folders)}`)
      assert.equal(ChatLoadFolderRegistryResponseSchema.safeParse(folders.result).success, true)

      // project 只读域（P3a-1）在基座上的两条：全新会话的空间快照答得出、且一个没绑过
      // 项目的会话读不到任何目录。真项目上的树/读/搜往返在 `sidecarProjectRead.test.ts`；
      // 这里只证明这个域**在通道表里而且是 fail-closed 的**——它是壳打开项目的第一跳。
      const overview = await client.request('smoke-overview', 'desktop:get-space-overview', {
        sessionId: 'smoke-session',
      })
      assert.equal(overview.ok, true, `空间快照失败：${JSON.stringify(overview)}`)
      const parsedOverview = DesktopSpaceOverviewSchema.safeParse(overview.result)
      assert.equal(parsedOverview.success, true)
      assert.deepEqual(
        parsedOverview.data?.projectRoots,
        [],
        '全新数据根上会话还没绑过任何项目根'
      )

      const unboundListing = await client.request('smoke-unbound', 'project:list-directory', {
        projectRoot: RepositoryRoot,
        sessionId: 'smoke-session',
      })
      assert.equal(unboundListing.ok, false, '未绑定的会话必须读不到项目目录')
      assert.match(JSON.stringify(unboundListing.error), /PERMISSION/u)

      // 未点亮的通道必须点名拒绝，不静默透传。
      const refused = await client.request('smoke-unknown', UnlitChannel, {})
      assert.equal(refused.ok, false)
      assert.match(JSON.stringify(refused.error), new RegExp(UnlitChannel, 'u'))

      // settings.json 与 Electron 侧 electron-store 逐字节同形（制表符缩进、无尾换行）。
      const settingsPath = join(sidecar.dataRoot, 'config/settings.json')
      const settingsSource = readFileSync(settingsPath, 'utf8')
      assert.equal(
        settingsSource,
        JSON.stringify(JSON.parse(settingsSource), undefined, '\t'),
        'settings.json 必须与 conf/electron-store 的序列化逐字节一致'
      )
    } finally {
      client.close()
    }

    const exitCode = await terminate(sidecar.child)
    assert.equal(exitCode, 0, 'SIGTERM 之后必须以 0 退出')
    assert.equal(
      existsSync(join(sidecar.dataRoot, 'run/velaros.lock')),
      false,
      '收敛必须释放数据根锁'
    )
  } finally {
    if (sidecar.child.exitCode === null) sidecar.child.kill('SIGKILL')
    rmSync(sidecar.dataRoot, { force: true, recursive: true })
  }
})
