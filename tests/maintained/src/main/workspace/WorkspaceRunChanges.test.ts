import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, realpathSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { after, describe, test } from 'node:test'

import { execa } from 'execa'

import type {
  DesktopProjectRunChangesCaptureResult,
  ProjectCheckpointPathRestore,
  ProjectRunChangeFile,
} from '@velaros/ipc'

import { GitShadowSnapshotEngine } from '@mods/project/main/snapshot/GitShadowSnapshotEngine'
import {
  AgentCommandGraceMs,
  type WorkspaceRawPathObserver,
  type WorkspaceRawPathSource,
  WorkspaceRunAttribution,
} from '@mods/project/main/snapshot/WorkspaceRunAttribution'
import { WorkspaceSnapshotService } from '@mods/project/main/snapshot/WorkspaceSnapshotService'

const dataRoot = await mkdtemp(join(tmpdir(), 'velaros-run-changes-data-'))
process.env.VELAROS_DATA_ROOT = dataRoot
after(async () => {
  await rm(dataRoot, { recursive: true, force: true })
})

/** 与用户本机的 git 配置隔离（签名、钩子、别名都不带进来）。 */
const GitEnv = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }

function git(cwd: string, args: string[]): string {
  return execFileSync('git', args, { cwd, env: GitEnv, encoding: 'utf8' })
}

const runGit = async (
  root: string,
  args: string[],
  extraEnv: Record<string, string> = {},
  options: { input?: string } = {}
): Promise<string> =>
  (await execa('git', args, { cwd: root, env: { ...GitEnv, ...extraEnv }, input: options.input }))
    .stdout

/** 假的文件监听：测试自己决定什么时候冒出哪个路径的事件（真实写盘照做）。 */
function createFakeWatcher() {
  const observers = new Set<WorkspaceRawPathObserver>()
  const source: WorkspaceRawPathSource = {
    observeRawPaths: async (_workspaceRoot, observer) => {
      observers.add(observer)
      return { stop: () => void observers.delete(observer) }
    },
  }
  return {
    source,
    emit: (...paths: string[]) => {
      for (const observer of [...observers]) for (const path of paths) observer.onPath(path)
    },
  }
}

interface Fixture {
  project: string
  clock: { now: number }
  watcher: ReturnType<typeof createFakeWatcher>
  attribution: WorkspaceRunAttribution
  snapshots: WorkspaceSnapshotService
  /** 真实写盘，同时记下这次改动的（假）ctime；null 为删除。 */
  writeFile: (path: string, content: Nullable<string>) => Promise<void>
  readChangeTime: (absolutePath: string) => Promise<Nullable<number>>
}

async function withRepository(run: (fixture: Fixture) => Promise<void>): Promise<void> {
  const project = await mkdtemp(join(tmpdir(), 'velaros-run-changes-'))
  try {
    git(project, ['init', '-q'])
    await writeFile(join(project, 'tracked.ts'), 'export const a = 1\n', 'utf8')
    await writeFile(join(project, 'removed.ts'), 'bye\n', 'utf8')
    git(project, ['add', '-A'])
    git(project, ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-q', '-m', 'base'])

    const realProject = realpathSync(project)
    const clock = { now: 1_757_000_000_000 }
    // 没记过的路径按「开账很久以前就在」算。
    const ctimes = new Map<string, number>()
    const readChangeTime = async (absolutePath: string): Promise<Nullable<number>> => {
      if (!existsSync(absolutePath)) return null
      return ctimes.get(relative(realProject, absolutePath).split(sep).join('/')) ?? 1_000
    }
    const touchParents = (path: string): void => {
      for (let cut = path.lastIndexOf('/'); cut > 0; cut = path.lastIndexOf('/', cut - 1)) {
        const parent = path.slice(0, cut)
        ctimes.set(parent, clock.now)
      }
      ctimes.set('', clock.now)
    }
    const fixtureWriteFile = async (path: string, content: Nullable<string>): Promise<void> => {
      const target = join(project, path)
      if (content === null) {
        await unlink(target)
        ctimes.delete(path)
        touchParents(path)
        return
      }
      const created = !existsSync(target)
      await mkdir(dirname(target), { recursive: true })
      await writeFile(target, content, 'utf8')
      ctimes.set(path, clock.now)
      if (created) touchParents(path)
    }

    const watcher = createFakeWatcher()
    const attribution = new WorkspaceRunAttribution(watcher.source, {
      now: () => clock.now,
      readChangeTime,
    })
    const snapshots = new WorkspaceSnapshotService(new GitShadowSnapshotEngine(runGit), attribution)
    await run({
      project,
      clock,
      watcher,
      attribution,
      snapshots,
      writeFile: fixtureWriteFile,
      readChangeTime,
    })
  } finally {
    await rm(project, { recursive: true, force: true })
  }
}

/** 开一轮：拍检查点（同时开账），交回这一轮 Agent 的动作与收尾采集。 */
async function startRound(fixture: Fixture, recordId: string) {
  const snapshot = await fixture.snapshots.capture({
    roots: [fixture.project],
    sessionId: 's',
    checkpointId: recordId,
    openRun: true,
  })
  assert.equal(snapshot.roots.length, 1)
  const activity = fixture.attribution.activityFor({ projectRoot: fixture.project, sessionId: 's' })
  const act = async (files: Record<string, Nullable<string>>): Promise<void> => {
    for (const [path, content] of Object.entries(files)) await fixture.writeFile(path, content)
    fixture.watcher.emit(...Object.keys(files))
  }
  return {
    snapshot,
    /** Agent 的写文件工具：落盘、监听回声、报告改过的路径。 */
    agentWrite: async (files: Record<string, Nullable<string>>): Promise<void> => {
      const finish = await activity.beginFileWrite(Object.keys(files))
      await act(files)
      finish({ changedPaths: Object.keys(files) })
    },
    /** Agent 的命令：命令跑着时写出来的文件。 */
    agentCommand: async (files: Record<string, Nullable<string>>): Promise<void> => {
      const end = activity.beginCommand()
      await act(files)
      end()
    },
    capture: (): Promise<DesktopProjectRunChangesCaptureResult> =>
      fixture.snapshots.captureRunChanges({
        sessionId: 's',
        checkpointId: recordId,
        before: snapshot,
      }),
  }
}

/** 用户在外部编辑器 / 终端里改文件：只有监听看得到。 */
async function editOutside(
  fixture: Fixture,
  files: Record<string, Nullable<string>>
): Promise<void> {
  for (const [path, content] of Object.entries(files)) await fixture.writeFile(path, content)
  fixture.watcher.emit(...Object.keys(files))
}

/** 让时钟走过写入回声与命令余量，后面的改动不再被算作前面那次动作的。 */
function passTime(fixture: Fixture): void {
  fixture.clock.now += AgentCommandGraceMs * 5
}

function byPath(capture: DesktopProjectRunChangesCaptureResult): Map<string, ProjectRunChangeFile> {
  return new Map(capture.changes.map((change) => [change.path, change]))
}

/**
 * 把一个文件撤回到 Agent 第一次动它之前（`first` 那一轮开跑前的样子），前提是它此刻仍是 Agent 最后
 * 留下的样子（`latest` 那一轮收尾时的样子）——renderer 的回溯计划就是这样逐个文件列出来的。
 */
function restoreOf(
  root: string,
  path: string,
  first: DesktopProjectRunChangesCaptureResult,
  latest: DesktopProjectRunChangesCaptureResult
): ProjectCheckpointPathRestore {
  return {
    root,
    path,
    expected: byPath(latest).get(path)!.after,
    target: byPath(first).get(path)!.before,
  }
}

async function read(fixture: Fixture, path: string): Promise<string> {
  return readFile(join(fixture.project, path), 'utf8')
}

void describe('workspace run changes attributed to the agent', () => {
  void test('a round lists only what the agent changed and marks files also edited outside the AI', async () => {
    await withRepository(async (fixture) => {
      await fixture.writeFile('mixed.ts', 'base\n')
      passTime(fixture)
      const round = await startRound(fixture, 'run-1')

      fixture.clock.now += 100
      await round.agentWrite({
        'tracked.ts': 'export const a = 2\nexport const b = 1\n',
        'created.ts': 'new\n',
        'removed.ts': null,
      })
      passTime(fixture)
      await round.agentCommand({ 'generated/out.txt': 'built\n' })
      passTime(fixture)
      // 运行期间用户自己改的：外部编辑器里新建了一个文件，又改了 Agent 也改过的 mixed.ts。
      await editOutside(fixture, { 'user.ts': 'mine\n' })
      passTime(fixture)
      await round.agentWrite({ 'mixed.ts': 'agent\n' })
      passTime(fixture)
      await editOutside(fixture, { 'mixed.ts': 'agent\nand mine\n' })
      passTime(fixture)

      const capture = await round.capture()
      assert.equal(capture.basis, 'observed')
      assert.deepEqual(capture.failedRoots, [])
      assert.deepEqual(
        Object.fromEntries(
          capture.changes.map((change) => [change.path, [change.status, change.attribution]])
        ),
        {
          'created.ts': ['added', 'agent'],
          'generated/out.txt': ['added', 'agent'],
          'mixed.ts': ['modified', 'mixed'],
          'removed.ts': ['deleted', 'agent'],
          'tracked.ts': ['modified', 'agent'],
        }
      )
      const byPath = new Map(capture.changes.map((change) => [change.path, change]))
      assert.match(byPath.get('tracked.ts')!.before!.oid, /^[0-9a-f]{40}$/u)
      assert.equal(byPath.get('created.ts')!.before, null)
      assert.equal(byPath.get('removed.ts')!.after, null)
      assert.match(byPath.get('tracked.ts')!.patch, /\+export const b = 1/u)
      assert.equal(byPath.get('tracked.ts')!.root, fixture.project)

      // 采完即关账：再有改动也不会记到这一轮头上。
      assert.equal(
        await fixture.attribution.resolve(
          { workspaceRoot: fixture.project, sessionId: 's', recordId: 'run-1' },
          [],
          { final: true }
        ),
        null
      )
    })
  })

  void test('rewind puts back only the agent’s files and keeps files edited outside the AI', async () => {
    await withRepository(async (fixture) => {
      for (const path of ['notes.ts', 'between.ts', 'later.ts', 'mixed.ts'])
        await fixture.writeFile(path, `${path}\n`)
      git(fixture.project, ['add', '-A'])
      git(fixture.project, [
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@t',
        'commit',
        '-q',
        '-m',
        'more',
      ])
      const headBefore = git(fixture.project, ['rev-parse', 'HEAD']).trim()
      passTime(fixture)

      // 第一轮：Agent 改、建、删；运行期间用户改了 notes.ts；mixed.ts 两边都改了。
      const first = await startRound(fixture, 'run-1')
      fixture.clock.now += 100
      await first.agentWrite({
        'tracked.ts': 'export const a = 2\nexport const b = 1\n',
        'deep/new/created.ts': 'new\n',
        'removed.ts': null,
        'between.ts': 'between by agent\n',
        'mixed.ts': 'mixed by agent\n',
      })
      passTime(fixture)
      await editOutside(fixture, {
        'notes.ts': 'notes by user\n',
        'mixed.ts': 'mixed by agent and user\n',
      })
      passTime(fixture)
      const firstCapture = await first.capture()

      // 两轮之间用户改了 between.ts（没有账本开着）。
      passTime(fixture)
      await fixture.writeFile('between.ts', 'between by user\n')
      passTime(fixture)

      // 第二轮：Agent 接着改 tracked.ts、between.ts，又改了 later.ts。
      const second = await startRound(fixture, 'run-2')
      fixture.clock.now += 100
      await second.agentWrite({
        'tracked.ts': 'export const a = 3\nexport const b = 1\n',
        'between.ts': 'between by user, then agent\n',
        'later.ts': 'later by agent\n',
      })
      passTime(fixture)
      const secondCapture = await second.capture()

      // 这一轮收尾之后用户又改了 later.ts。
      passTime(fixture)
      await fixture.writeFile('later.ts', 'later by agent, then user\n')

      // 回溯计划的依据都在两轮的记录里：mixed.ts 两边都改过；第二轮开跑前的 between.ts 已不是第一轮
      // Agent 留下的样子（两轮之间被改过）——这两个不撤回。其余只被 Agent 改过的逐个撤回。
      assert.equal(byPath(firstCapture).get('mixed.ts')?.attribution, 'mixed')
      assert.equal(byPath(firstCapture).has('notes.ts'), false)
      assert.notDeepEqual(
        byPath(secondCapture).get('between.ts')?.before,
        byPath(firstCapture).get('between.ts')?.after
      )
      assert.deepEqual(
        byPath(secondCapture).get('tracked.ts')?.before,
        byPath(firstCapture).get('tracked.ts')?.after
      )
      const restores = [
        restoreOf(fixture.project, 'tracked.ts', firstCapture, secondCapture),
        restoreOf(fixture.project, 'deep/new/created.ts', firstCapture, firstCapture),
        restoreOf(fixture.project, 'removed.ts', firstCapture, firstCapture),
        restoreOf(fixture.project, 'later.ts', secondCapture, secondCapture),
      ]
      const result = await fixture.snapshots.restorePaths({ paths: restores })
      assert.deepEqual(result.failedRoots, [])
      assert.deepEqual(result.restoredPaths.map(({ path }) => path).sort(), [
        'deep/new/created.ts',
        'removed.ts',
        'tracked.ts',
      ])
      // 收尾之后又被改过的：此刻已不是 Agent 留下的样子，不动它，交回说明。
      assert.deepEqual(result.changedSince, [{ root: fixture.project, path: 'later.ts' }])

      // Agent 的改动撤回：改过的回到原样，删掉的重建，新建的连同空出来的目录一起删掉。
      assert.equal(await read(fixture, 'tracked.ts'), 'export const a = 1\n')
      assert.equal(await read(fixture, 'removed.ts'), 'bye\n')
      assert.equal(existsSync(join(fixture.project, 'deep')), false)
      // AI 之外的改动一个不少。
      assert.equal(await read(fixture, 'notes.ts'), 'notes by user\n')
      assert.equal(await read(fixture, 'between.ts'), 'between by user, then agent\n')
      assert.equal(await read(fixture, 'later.ts'), 'later by agent, then user\n')
      assert.equal(await read(fixture, 'mixed.ts'), 'mixed by agent and user\n')
      // 用户的分支与暂存区原样。
      assert.equal(git(fixture.project, ['rev-parse', 'HEAD']).trim(), headBefore)
      assert.equal(git(fixture.project, ['diff', '--cached', '--name-only']).trim(), '')

      // 再撤回一次：它们都已不是 Agent 留下的样子，一个也不动；路径越出项目根直接拒绝。
      const again = await fixture.snapshots.restorePaths({ paths: restores })
      assert.deepEqual(again.restoredPaths, [])
      assert.deepEqual(again.changedSince.map(({ path }) => path).sort(), [
        'deep/new/created.ts',
        'later.ts',
        'removed.ts',
        'tracked.ts',
      ])
      const escape = await fixture.snapshots.restorePaths({
        paths: [{ root: fixture.project, path: '../escape.ts', expected: null, target: null }],
      })
      assert.equal(escape.failedRoots.length, 1)
      assert.match(escape.failedRoots[0]!.error, /Invalid checkpoint path/u)
    })
  })

  void test('a checkpoint written before attribution keeps rewinding the whole checkpoint', async () => {
    await withRepository(async (fixture) => {
      // 旧版本拍的检查点：没开账，也没有归属记录。
      const legacy = await fixture.snapshots.capture({
        roots: [fixture.project],
        sessionId: 's',
        checkpointId: 'old-run',
      })
      await fixture.writeFile('tracked.ts', 'changed by agent\n')
      await fixture.writeFile('user.ts', 'changed by user\n')

      const restored = await fixture.snapshots.restore({ snapshot: legacy })
      assert.equal(restored.restoredRoots, 1)
      assert.equal(await read(fixture, 'tracked.ts'), 'export const a = 1\n')
      assert.equal(existsSync(join(fixture.project, 'user.ts')), false)

      // 收尾时这一轮没有账本：认不出谁改的，差异里的文件一律按混改算（列出来、回溯不碰）。
      await fixture.writeFile('tracked.ts', 'changed again\n')
      const unknown = await fixture.snapshots.captureRunChanges({
        sessionId: 's',
        checkpointId: 'old-run',
        before: legacy,
      })
      assert.equal(unknown.basis, 'unknown')
      assert.deepEqual(
        unknown.changes.map((change) => [change.path, change.attribution]),
        [['tracked.ts', 'mixed']]
      )
    })
  })

  void test('round records survive a restart and still rewind only the agent’s files', async () => {
    await withRepository(async (fixture) => {
      await fixture.writeFile('mixed.ts', 'base\n')
      passTime(fixture)
      const round = await startRound(fixture, 'run-1')
      fixture.clock.now += 100
      await round.agentWrite({
        'tracked.ts': 'export const a = 2\nexport const b = 1\n',
        'mixed.ts': 'agent\n',
      })
      passTime(fixture)
      await editOutside(fixture, { 'user.ts': 'mine\n', 'mixed.ts': 'agent and mine\n' })
      passTime(fixture)
      const capture = await round.capture()

      // 重启：这一轮的记录（renderer 落盘的那份）读回来；主进程里的账本、快照服务全是新实例。
      const stored = JSON.parse(JSON.stringify(capture)) as DesktopProjectRunChangesCaptureResult
      assert.deepEqual(stored.changes.map((change) => [change.path, change.attribution]).sort(), [
        ['mixed.ts', 'mixed'],
        ['tracked.ts', 'agent'],
      ])
      const restarted = new WorkspaceSnapshotService(
        new GitShadowSnapshotEngine(runGit),
        new WorkspaceRunAttribution(createFakeWatcher().source)
      )
      const result = await restarted.restorePaths({
        paths: [restoreOf(fixture.project, 'tracked.ts', stored, stored)],
      })
      assert.deepEqual(result.restoredPaths, [{ root: fixture.project, path: 'tracked.ts' }])
      assert.equal(await read(fixture, 'tracked.ts'), 'export const a = 1\n')
      assert.equal(await read(fixture, 'mixed.ts'), 'agent and mine\n')
      assert.equal(await read(fixture, 'user.ts'), 'mine\n')
    })
  })

  void test(
    'the final capture waits for the last command’s late writes',
    { timeout: 10_000 },
    async () => {
      await withRepository(async (fixture) => {
        // 真实时钟、真实 ctime：余量按真实时间走。
        const attribution = new WorkspaceRunAttribution(fixture.watcher.source)
        const snapshots = new WorkspaceSnapshotService(
          new GitShadowSnapshotEngine(runGit),
          attribution
        )
        const snapshot = await snapshots.capture({
          roots: [fixture.project],
          sessionId: 's',
          checkpointId: 'run',
          openRun: true,
        })
        attribution.activityFor({ projectRoot: fixture.project, sessionId: 's' }).beginCommand()()
        const capturing = snapshots.captureRunChanges({
          sessionId: 's',
          checkpointId: 'run',
          before: snapshot,
        })
        // 命令已经返回，它的子进程过了一会儿才把文件写完。
        await delay(150)
        await mkdir(join(fixture.project, 'late'), { recursive: true })
        await writeFile(join(fixture.project, 'late', 'output.txt'), 'flushed late\n', 'utf8')
        fixture.watcher.emit('late/output.txt')

        const capture = await capturing
        assert.deepEqual(
          capture.changes.map((change) => [change.path, change.attribution]),
          [['late/output.txt', 'agent']]
        )
      })
    }
  )

  void test('a folder that is not a repository opens no ledger', async () => {
    await withRepository(async (fixture) => {
      const plain = await mkdtemp(join(tmpdir(), 'velaros-run-changes-plain-'))
      try {
        const snapshot = await fixture.snapshots.capture({
          roots: [plain],
          sessionId: 's',
          checkpointId: 'c',
          openRun: true,
        })
        assert.deepEqual(snapshot, { roots: [] })
        assert.equal(
          await fixture.attribution.resolve(
            { workspaceRoot: plain, sessionId: 's', recordId: 'c' },
            [],
            { final: true }
          ),
          null
        )
      } finally {
        await rm(plain, { recursive: true, force: true })
      }
    })
  })
})
