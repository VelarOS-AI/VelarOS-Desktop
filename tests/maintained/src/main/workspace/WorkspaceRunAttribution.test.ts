import assert from 'node:assert/strict'
import { relative, sep } from 'node:path'
import { describe, test } from 'node:test'

import {
  AgentCommandGraceMs,
  type WorkspaceRawPathObserver,
  type WorkspaceRawPathSource,
  WorkspaceRunAttribution,
} from '@mods/project/main/snapshot/WorkspaceRunAttribution'

const Root = '/work/attribution-app'
type ChangeStatus = 'added' | 'deleted' | 'modified'

/** 假的文件监听：测试自己决定什么时候冒出哪个路径的事件（到达时刻与文件真正改动的时刻无关）。 */
function createFakeWatcher(options: { unavailable?: boolean } = {}) {
  const observers = new Set<WorkspaceRawPathObserver>()
  const source: WorkspaceRawPathSource = {
    observeRawPaths: async (_workspaceRoot, observer) => {
      if (options.unavailable) throw new Error('fs.watch failed')
      observers.add(observer)
      return { stop: () => void observers.delete(observer) }
    },
  }
  return {
    source,
    emit: (...paths: string[]) => {
      for (const observer of [...observers]) for (const path of paths) observer.onPath(path)
    },
    fail: () => {
      for (const observer of [...observers]) observer.onError()
    },
    observerCount: () => observers.size,
  }
}

/** 假的文件系统：只有 ctime。新建、删除一个文件同时改它上级目录的 ctime（与真实文件系统一致）。 */
function createFakeFiles(clock: { now: number }) {
  const ctimes = new Map<string, number>([['', 0]])
  const parentOf = (path: string): string => {
    const cut = path.lastIndexOf('/')
    return cut < 0 ? '' : path.slice(0, cut)
  }
  return {
    readChangeTime: async (absolutePath: string): Promise<Nullable<number>> =>
      ctimes.get(relative(Root, absolutePath).split(sep).join('/')) ?? null,
    /** 开账之前就在的文件与目录。 */
    existing(...paths: string[]) {
      for (const path of paths) ctimes.set(path, 1_000)
    },
    /** 改一个已有文件的内容：只动它自己的 ctime。 */
    write(path: string, at = clock.now) {
      ctimes.set(path, at)
    },
    /** 新建文件（连同缺的上级目录）。 */
    create(path: string, at = clock.now) {
      let parent = parentOf(path)
      while (parent && !ctimes.has(parent)) {
        ctimes.set(parent, at)
        parent = parentOf(parent)
      }
      ctimes.set(parent, at)
      ctimes.set(path, at)
    },
    remove(path: string, at = clock.now) {
      ctimes.delete(path)
      ctimes.set(parentOf(path), at)
    },
    /** 整个目录挪进来：目录自己的 ctime 变，里面的文件保留原来的 ctime。 */
    moveIn(directory: string, files: string[], at = clock.now) {
      ctimes.set(parentOf(directory), at)
      ctimes.set(directory, at)
      for (const file of files) ctimes.set(file, 1_000)
    },
  }
}

async function createLedger(options: { unavailable?: boolean } = {}) {
  const clock = { now: 10_000 }
  const files = createFakeFiles(clock)
  const watcher = createFakeWatcher(options)
  const attribution = new WorkspaceRunAttribution(watcher.source, {
    now: () => clock.now,
    readChangeTime: files.readChangeTime,
  })
  const run = { workspaceRoot: Root, sessionId: 'session-a', recordId: 'run-1' }
  await attribution.begin(run)
  const activity = attribution.activityFor({ projectRoot: Root, sessionId: 'session-a' })
  const resolve = async (changes: Array<[string, ChangeStatus]>, final = false) => {
    const result = await attribution.resolve(
      run,
      changes.map(([path, status]) => ({ path, status })),
      { final }
    )
    assert.ok(result)
    return { basis: result.basis, origins: Object.fromEntries(result.origins) }
  }
  return { attribution, activity, clock, files, run, resolve, watcher }
}

void describe('WorkspaceRunAttribution', () => {
  void test('the paths a write reports are the agent’s, and its own echoes still are when they arrive seconds later', async () => {
    const { activity, clock, files, resolve, watcher } = await createLedger()
    files.existing('src', 'src/b.ts', 'src/untouched.ts')

    clock.now += 100
    const finish = await activity.beginFileWrite(['src/new/dir/a.ts', 'src/b.ts'])
    files.create('src/new/dir/a.ts')
    files.write('src/b.ts')
    clock.now += 20
    finish({ changedPaths: ['src/new/dir/a.ts', './src/b.ts'] })
    // FSEvents 在负载下成批晚到好几秒：新文件本身、顺带建出来的上级目录、改过的文件一起到。
    clock.now += 6_000
    watcher.emit('src/new/dir/a.ts', 'src/new', 'src/new/dir', 'src/b.ts')

    assert.deepEqual(
      await resolve([
        ['src/new/dir/a.ts', 'added'],
        ['src/b.ts', 'modified'],
        ['src/untouched.ts', 'modified'],
      ]),
      { basis: 'observed', origins: { 'src/new/dir/a.ts': 'agent', 'src/b.ts': 'agent' } }
    )
  })

  void test('command side effects are judged by when the file changed, not when its event arrived', async () => {
    const { activity, clock, files, resolve, watcher } = await createLedger()
    files.existing('notes.md', 'user.md', 'dist')

    // 命令开跑前 100ms 用户刚存了 user.md：它的事件到得晚，落在命令的时间窗里，仍是用户的。
    clock.now += 1_000
    files.write('user.md')
    clock.now += 100
    const endCommand = activity.beginCommand()
    watcher.emit('user.md')
    clock.now += 100
    files.create('dist/app.js')
    clock.now += 200
    endCommand()
    // 子进程最后几笔落盘：余量之内仍算这条命令的；余量之后的是别人的。
    clock.now += AgentCommandGraceMs - 10
    files.create('dist/late.js')
    clock.now += 20
    files.write('notes.md')
    // 命令产物的事件在命令结束好几秒后才到：照样算命令的。
    clock.now += 8_000
    watcher.emit('dist/app.js', 'dist/late.js', 'notes.md')

    assert.deepEqual(
      (
        await resolve([
          ['user.md', 'modified'],
          ['dist/app.js', 'added'],
          ['dist/late.js', 'added'],
          ['notes.md', 'modified'],
        ])
      ).origins,
      { 'dist/app.js': 'agent', 'dist/late.js': 'agent' }
    )
  })

  void test('a file both sides touched is mixed, including through its parent folder and explicit user writes', async () => {
    const { attribution, activity, clock, files, resolve, watcher } = await createLedger()
    files.existing('src', 'src/a.ts', 'src/c.ts', 'src/only-agent.ts', 'lib', 'lib/x.ts')

    // 用户先在外部编辑器里改了 a.ts（事件还没到），Agent 之后也改了它：动手前那一眼认出来。
    clock.now += 1_000
    files.write('src/a.ts')
    clock.now += 2_000
    const finishA = await activity.beginFileWrite(['src/a.ts', 'src/only-agent.ts'])
    files.write('src/a.ts')
    files.write('src/only-agent.ts')
    finishA({ changedPaths: ['src/a.ts', 'src/only-agent.ts'] })

    // 命令跑着的时候用户在 Git 界面里丢弃了 c.ts 的改动：落在命令窗里，但界面明确报了是用户。
    clock.now += 2_000
    const endCommand = activity.beginCommand()
    files.write('src/c.ts')
    watcher.emit('src/c.ts')
    attribution.recordUserWrites({ workspaceRoot: Root, paths: ['src/c.ts', `${Root}/src/d.ts`] })
    endCommand()

    // 用户把 lib 整个挪走又挪回来（目录级事件），Agent 写过里面的文件。
    clock.now += 5_000
    files.moveIn('lib', ['lib/x.ts'])
    watcher.emit('lib')
    clock.now += 100
    const finishX = await activity.beginFileWrite(['lib/x.ts'])
    files.write('lib/x.ts')
    finishX({ changedPaths: ['lib/x.ts'] })

    assert.deepEqual(
      (
        await resolve([
          ['src/a.ts', 'modified'],
          ['src/only-agent.ts', 'modified'],
          ['src/c.ts', 'modified'],
          ['lib/x.ts', 'modified'],
        ])
      ).origins,
      {
        'src/a.ts': 'mixed',
        'src/only-agent.ts': 'agent',
        'src/c.ts': 'mixed',
        'lib/x.ts': 'mixed',
      }
    )
  })

  void test('an agent-written file changed afterwards is mixed even when that change’s event never arrives', async () => {
    const { activity, clock, files, resolve } = await createLedger()
    files.existing('x.ts', 'y.ts', 'z.ts')

    clock.now += 500
    const finish = await activity.beginFileWrite(['x.ts', 'y.ts', 'z.ts'])
    files.write('x.ts')
    files.write('y.ts')
    files.write('z.ts')
    // 内核在审批期间发现 z.ts 被别人改过、rebase 后才写：两边都动过。
    finish({ changedPaths: ['x.ts', 'y.ts', 'z.ts'], concurrentlyChangedPaths: ['z.ts'] })

    // 收尾前用户改了 x.ts，监听事件还没到。
    clock.now += 5_000
    files.write('x.ts')
    // 之后 Agent 的格式化命令又改了 y.ts：仍是 Agent 的。
    clock.now += 2_000
    const endCommand = activity.beginCommand()
    files.write('y.ts')
    endCommand()

    assert.deepEqual(
      (
        await resolve(
          [
            ['x.ts', 'modified'],
            ['y.ts', 'modified'],
            ['z.ts', 'modified'],
          ],
          true
        )
      ).origins,
      { 'x.ts': 'mixed', 'y.ts': 'agent', 'z.ts': 'mixed' }
    )
  })

  void test('the agent’s own deletion stays the agent’s however late its event arrives; a deletion after its write is mixed', async () => {
    const { activity, clock, files, resolve, watcher } = await createLedger()
    files.existing('src', 'src/obsolete.ts', 'src/edited.ts')

    // Agent 删了 obsolete.ts，接着又在同一目录里新建文件：src 的 ctime 跟着变到后一次写入。
    clock.now += 500
    const remove = await activity.beginFileWrite(['src/obsolete.ts'])
    files.remove('src/obsolete.ts')
    remove({ changedPaths: ['src/obsolete.ts'] })
    clock.now += 1_000
    const write = await activity.beginFileWrite(['src/fresh.ts', 'src/edited.ts'])
    files.create('src/fresh.ts')
    files.write('src/edited.ts')
    write({ changedPaths: ['src/fresh.ts', 'src/edited.ts'] })
    // 之后用户在外面删了 Agent 刚改过的 edited.ts。
    clock.now += 3_000
    files.remove('src/edited.ts')
    // 事件都晚到：已经不在的路径只能按上级目录的 ctime（此刻是用户那次删除）认。
    clock.now += 6_000
    watcher.emit('src/obsolete.ts', 'src/fresh.ts', 'src/edited.ts')

    assert.deepEqual(
      (
        await resolve(
          [
            ['src/obsolete.ts', 'deleted'],
            ['src/fresh.ts', 'added'],
            ['src/edited.ts', 'deleted'],
          ],
          true
        )
      ).origins,
      { 'src/obsolete.ts': 'agent', 'src/fresh.ts': 'agent', 'src/edited.ts': 'mixed' }
    )
  })

  void test('changes nobody reported are classified at capture by their change time', async () => {
    const { activity, clock, files, resolve } = await createLedger()
    files.existing('src', 'src/mod.ts', 'src/gone.ts', 'src/user.ts')

    // 命令改出来的文件的事件全被合并掉 / 还没到：收尾时按每个文件眼下的 ctime 认。
    clock.now += 1_000
    const endCommand = activity.beginCommand()
    files.write('src/mod.ts')
    files.create('src/added.ts')
    files.remove('src/gone.ts')
    // 整个目录挪进来：里面的文件保留原来的 ctime，按这一轮里变过的上级目录认。
    files.moveIn('moved', ['moved/deep/file.ts'])
    endCommand()
    clock.now += 5_000
    files.write('src/user.ts')

    assert.deepEqual(
      (
        await resolve(
          [
            ['src/mod.ts', 'modified'],
            ['src/added.ts', 'added'],
            ['src/gone.ts', 'deleted'],
            ['moved/deep/file.ts', 'added'],
            ['src/user.ts', 'modified'],
          ],
          true
        )
      ).origins,
      {
        'src/mod.ts': 'agent',
        'src/added.ts': 'agent',
        'src/gone.ts': 'agent',
        'moved/deep/file.ts': 'agent',
      }
    )

    // 它与它的上级目录（直到项目根）这一轮里都没变过：认不出什么时候、被谁放进来的，不算 Agent 的。
    const unexplained = await createLedger()
    unexplained.files.existing('old', 'old/file.ts')
    const endUnexplained = unexplained.activity.beginCommand()
    endUnexplained()
    assert.deepEqual((await unexplained.resolve([['old/file.ts', 'added']], true)).origins, {})
  })

  void test('a change during a still-running write waits for its result before it is judged', async () => {
    const { activity, clock, files, resolve, watcher } = await createLedger()
    files.existing('src', 'src/echo.ts', 'src/someone-else.ts', 'src/orphan.ts')
    const changes: Array<[string, ChangeStatus]> = [
      ['src/echo.ts', 'modified'],
      ['src/someone-else.ts', 'modified'],
    ]

    clock.now += 500
    const finish = await activity.beginFileWrite(['src/echo.ts'])
    files.write('src/echo.ts')
    files.write('src/someone-else.ts')
    watcher.emit('src/echo.ts', 'src/someone-else.ts')
    // 结果还没出来：先不认谁的。
    assert.deepEqual((await resolve(changes)).origins, {})

    clock.now += 50
    finish({ changedPaths: ['src/echo.ts'] })
    clock.now += 5_000
    const other = await activity.beginFileWrite(['src/someone-else.ts'])
    files.write('src/someone-else.ts')
    other({ changedPaths: ['src/someone-else.ts'] })
    assert.deepEqual((await resolve(changes)).origins, {
      'src/echo.ts': 'agent',
      'src/someone-else.ts': 'mixed',
    })

    // 一次写入到最后都没报结果：它窗里的改动收尾时一律按 AI 之外的算。
    clock.now += 5_000
    await activity.beginFileWrite([])
    clock.now += 100
    files.write('src/orphan.ts')
    watcher.emit('src/orphan.ts')
    clock.now += 5_000
    const late = await activity.beginFileWrite(['src/orphan.ts'])
    files.write('src/orphan.ts')
    late({ changedPaths: ['src/orphan.ts'] })
    assert.deepEqual((await resolve([['src/orphan.ts', 'modified']])).origins, {
      'src/orphan.ts': 'agent',
    })
    assert.deepEqual((await resolve([['src/orphan.ts', 'modified']], true)).origins, {
      'src/orphan.ts': 'mixed',
    })
  })

  void test('another session’s agent writing in the same project is not this session’s agent', async () => {
    const { attribution, activity, files, resolve } = await createLedger()
    files.existing('shared.ts', 'only-a.ts', 'only-b.ts')
    const other = { workspaceRoot: Root, sessionId: 'session-b', recordId: 'run-b' }
    await attribution.begin(other)
    const otherActivity = attribution.activityFor({ projectRoot: Root, sessionId: 'session-b' })

    const finishB = await otherActivity.beginFileWrite(['shared.ts', 'only-b.ts'])
    finishB({ changedPaths: ['shared.ts', 'only-b.ts'] })
    const finishA = await activity.beginFileWrite(['shared.ts', 'only-a.ts'])
    finishA({ changedPaths: ['shared.ts', 'only-a.ts'] })

    const changes: Array<[string, ChangeStatus]> = [
      ['shared.ts', 'modified'],
      ['only-a.ts', 'modified'],
      ['only-b.ts', 'modified'],
    ]
    assert.deepEqual((await resolve(changes)).origins, {
      'shared.ts': 'mixed',
      'only-a.ts': 'agent',
    })
    const otherResult = await attribution.resolve(
      other,
      changes.map(([path, status]) => ({ path, status })),
      { final: true }
    )
    assert.deepEqual(Object.fromEntries(otherResult!.origins), {
      'shared.ts': 'mixed',
      'only-b.ts': 'agent',
    })
  })

  void test('without a working watcher the write tools and command side effects still count by change time', async () => {
    const unavailable = await createLedger({ unavailable: true })
    unavailable.files.existing('notes.md')
    unavailable.clock.now += 500
    const endCommand = unavailable.activity.beginCommand()
    const finish = await unavailable.activity.beginFileWrite(['src/tool.ts'])
    unavailable.files.create('src/tool.ts')
    finish({ changedPaths: ['src/tool.ts'] })
    unavailable.files.create('dist/generated.js')
    endCommand()
    unavailable.clock.now += 5_000
    unavailable.files.write('notes.md')
    assert.deepEqual(
      await unavailable.resolve([
        ['src/tool.ts', 'added'],
        ['dist/generated.js', 'added'],
        ['notes.md', 'modified'],
      ]),
      { basis: 'unwatched', origins: { 'src/tool.ts': 'agent', 'dist/generated.js': 'agent' } }
    )

    // 中途出错：之前认下的照样算，结论标成监听不可用。
    const lost = await createLedger()
    lost.clock.now += 500
    const endLost = lost.activity.beginCommand()
    lost.files.create('dist/generated.js')
    lost.watcher.emit('dist/generated.js')
    endLost()
    lost.watcher.fail()
    assert.deepEqual(await lost.resolve([['dist/generated.js', 'added']]), {
      basis: 'unwatched',
      origins: { 'dist/generated.js': 'agent' },
    })
  })

  void test('user mutations are outside edits and kernel writes inside them are not the agent’s', async () => {
    const { attribution, activity, clock, files, resolve, watcher } = await createLedger()
    files.existing('src', 'src/undone.ts', 'src/console.ts', 'src/agent-during-console.ts')

    // 用户在命令台里开着一个长驻命令：这期间 Agent 自己写的文件仍是 Agent 的。
    clock.now += 100
    const endConsole = attribution.beginUserActivity(Root)
    clock.now += 100
    const finish = await activity.beginFileWrite(['src/agent-during-console.ts'])
    files.write('src/agent-during-console.ts')
    finish({ changedPaths: ['src/agent-during-console.ts'] })
    clock.now += 3_000
    watcher.emit('src/agent-during-console.ts')
    endConsole()

    clock.now += 500
    const endCommand = activity.beginCommand()
    // 命令台里的命令与 Agent 命令同时在跑：这段时间里变的文件两边都可能是。
    await attribution.runUserMutation({ workspaceRoot: Root }, async () => {
      files.write('src/console.ts')
    })
    endCommand()
    // 撤销一处改动：调用链里内核写入不算 Agent 的，改到的路径记成用户的。
    clock.now += 5_000
    let insideUserMutation = false
    await attribution.runUserMutation(
      { workspaceRoot: Root, paths: ['src/undone.ts'] },
      async () => {
        insideUserMutation = attribution.isUserMutation()
        files.write('src/undone.ts')
      }
    )
    assert.equal(insideUserMutation, true)
    assert.equal(attribution.isUserMutation(), false)

    assert.deepEqual(
      (
        await resolve([
          ['src/console.ts', 'modified'],
          ['src/undone.ts', 'modified'],
          ['src/agent-during-console.ts', 'modified'],
        ])
      ).origins,
      { 'src/console.ts': 'mixed', 'src/agent-during-console.ts': 'agent' }
    )
  })

  void test('writes from a subdirectory override are rebased onto the round’s root', async () => {
    const { attribution, clock, files, resolve } = await createLedger()
    files.existing('packages', 'packages/app', 'packages/app/a.ts')
    const nested = attribution.activityFor({
      projectRoot: `${Root}/packages/app`,
      sessionId: 'session-a',
    })

    clock.now += 500
    const finish = await nested.beginFileWrite(['a.ts'])
    files.write('packages/app/a.ts')
    finish({ changedPaths: ['a.ts'] })

    assert.deepEqual((await resolve([['packages/app/a.ts', 'modified']])).origins, {
      'packages/app/a.ts': 'agent',
    })
  })

  void test('the final capture waits out the last command’s grace, and finishing closes the ledger', async () => {
    const { attribution, activity, clock, run, watcher } = await createLedger()
    assert.equal(attribution.settleDelayMs(run), 0)

    const endCommand = activity.beginCommand()
    assert.equal(attribution.settleDelayMs(run), AgentCommandGraceMs)
    endCommand()
    clock.now += 300
    assert.equal(attribution.settleDelayMs(run), AgentCommandGraceMs - 300)
    clock.now += AgentCommandGraceMs
    assert.equal(attribution.settleDelayMs(run), 0)

    assert.equal(watcher.observerCount(), 1)
    attribution.finish(run)
    assert.equal(watcher.observerCount(), 0)
    assert.equal(await attribution.resolve(run, [], { final: true }), null)
    // 关账之后再报的写入没有去处，也不出错。
    const finish = await activity.beginFileWrite(['a.ts'])
    finish({ changedPaths: ['a.ts'] })
    activity.beginCommand()()
  })

  void test('a new round takes over the session’s reports while the previous round still resolves on its own', async () => {
    const { attribution, activity, files, resolve, run, watcher } = await createLedger()
    files.existing('round-1.ts', 'round-2.ts')
    const first = await activity.beginFileWrite(['round-1.ts'])
    first({ changedPaths: ['round-1.ts'] })

    const next = { ...run, recordId: 'run-2' }
    await attribution.begin(next)
    const second = await activity.beginFileWrite(['round-2.ts'])
    second({ changedPaths: ['round-2.ts'] })

    const changes: Array<[string, ChangeStatus]> = [
      ['round-1.ts', 'modified'],
      ['round-2.ts', 'modified'],
    ]
    assert.deepEqual((await resolve(changes)).origins, { 'round-1.ts': 'agent' })
    const nextResult = await attribution.resolve(
      next,
      changes.map(([path, status]) => ({ path, status })),
      { final: true }
    )
    assert.deepEqual(Object.fromEntries(nextResult!.origins), { 'round-2.ts': 'agent' })

    // 会话被移除：这个会话的账本全部作废。
    attribution.discard({ sessionId: run.sessionId })
    assert.equal(await attribution.resolve(run, [], { final: true }), null)
    assert.equal(await attribution.resolve(next, [], { final: true }), null)
    assert.equal(watcher.observerCount(), 0)
  })
})
