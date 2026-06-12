/**
 * @test-meta
 * title: 工作区智能体信号协调器
 * summary: 主进程 · 工作区信号：验证工作区智能体信号协调器的核心行为与回归场景。
 * area: main
 */
import '@shared/extensions'

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

import { test } from 'bun:test'

import { storagePathService } from '../../../../../main/storage/core/PathService'
import { WorkspaceCollaborationCoordinator } from '../../../../../main/workspace/collaboration'
import { WorkspaceRootService } from '../../../../../main/workspace/domain'
import {
  WorkspaceAgentSignalsCoordinator,
  WorkspaceFilesystemWatcherDebounceMs,
} from '../../../../../main/workspace/domain/signals'

function delay(ms: number): Promise<void> {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms))
}

function createWorkspaceAgentSignalsCoordinator(
  rootService = new WorkspaceRootService(),
  collaborationCoordinator?: WorkspaceCollaborationCoordinator
): WorkspaceAgentSignalsCoordinator {
  return new WorkspaceAgentSignalsCoordinator(
    rootService,
    async () => undefined,
    () => undefined,
    collaborationCoordinator,
  )
}

test('WorkspaceAgentSignalsCoordinator returns null hints without active workspace root', () => {
  const coordinator = createWorkspaceAgentSignalsCoordinator()
  coordinator.start()

  const hints = coordinator.consumeHintsForAgentTurn(
    { notifyExternalFilesystemTouches: () => {} },
    null,
    'session-test',
  )

  assert.equal(hints.workspaceFilesystemTouchHint, null)
  assert.equal(hints.workspaceActiveEditorHint, null)

  coordinator.dispose()
})

test('WorkspaceAgentSignalsCoordinator creates watcher on execution and reuses it until session deletion', async () => {
  const rootService = new WorkspaceRootService()
  const coordinator = createWorkspaceAgentSignalsCoordinator(rootService)
  const projectRoot = await mkdtemp(join(tmpdir(), 'velaros-agent-signals-watch-'))
  const sessionId = 'sess-watch'
  const touched: string[][] = []
  let release: LooseOptional<() => void> = null
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (nextSessionId: string) =>
      join(projectRoot, '.sessions', nextSessionId)
    storagePathService.getSessionWorkspaceDir = (nextSessionId: string) =>
      join(projectRoot, '.sessions', nextSessionId)

    coordinator.start()
    rootService.addRoot(sessionId, projectRoot)

    await writeFile(join(projectRoot, 'before.txt'), 'before')
    await delay(WorkspaceFilesystemWatcherDebounceMs + 120)

    const before = coordinator.consumeHintsForAgentTurn(
      { notifyExternalFilesystemTouches: (paths) => touched.push([...paths]) },
      projectRoot,
      sessionId,
    )
    assert.equal(before.workspaceFilesystemTouchHint, null)
    assert.deepEqual(touched.at(-1), [])

    release = coordinator.beginExecutionSession(sessionId)
    await mkdir(join(projectRoot, '.data'), { recursive: true })
    await writeFile(join(projectRoot, '.data', 'internal.txt'), 'internal')
    await writeFile(join(projectRoot, 'during.txt'), 'during')
    await delay(WorkspaceFilesystemWatcherDebounceMs + 120)

    const during = coordinator.consumeHintsForAgentTurn(
      { notifyExternalFilesystemTouches: (paths) => touched.push([...paths]) },
      projectRoot,
      sessionId,
    )
    assert.ok(during.workspaceFilesystemTouchHint?.includes('during.txt'))
    assert.equal(during.workspaceFilesystemTouchHint?.includes('.data/internal.txt'), false)
    assert.deepEqual(touched.at(-1), ['during.txt'])

    release()
    release = null
    await writeFile(join(projectRoot, 'after.txt'), 'after')
    await delay(WorkspaceFilesystemWatcherDebounceMs + 120)

    const after = coordinator.consumeHintsForAgentTurn(
      { notifyExternalFilesystemTouches: (paths) => touched.push([...paths]) },
      projectRoot,
      sessionId,
    )
    assert.ok(after.workspaceFilesystemTouchHint?.includes('after.txt'))
    assert.deepEqual(touched.at(-1), ['after.txt'])

    await rootService.deleteSession(sessionId)
    await writeFile(join(projectRoot, 'deleted-session.txt'), 'deleted')
    await delay(WorkspaceFilesystemWatcherDebounceMs + 120)

    const deleted = coordinator.consumeHintsForAgentTurn(
      { notifyExternalFilesystemTouches: (paths) => touched.push([...paths]) },
      projectRoot,
      sessionId,
    )
    assert.equal(deleted.workspaceFilesystemTouchHint, null)
    assert.deepEqual(touched.at(-1), [])
  } finally {
    release?.()
    coordinator.dispose()
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(projectRoot, { recursive: true, force: true })
  }
})

test('WorkspaceAgentSignalsCoordinator only watches active project root and follows active root changes', async () => {
  const rootService = new WorkspaceRootService()
  const coordinator = createWorkspaceAgentSignalsCoordinator(rootService)
  const projectA = await mkdtemp(join(tmpdir(), 'velaros-agent-signals-active-a-'))
  const projectB = await mkdtemp(join(tmpdir(), 'velaros-agent-signals-active-b-'))
  const sessionId = 'sess-active-root'
  let release: LooseOptional<() => void> = null
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (nextSessionId: string) =>
      join(projectA, '.sessions', nextSessionId)
    storagePathService.getSessionWorkspaceDir = (nextSessionId: string) =>
      join(projectA, '.sessions', nextSessionId)

    coordinator.start()
    rootService.addRoot(sessionId, projectA)
    rootService.addRoot(sessionId, projectB)
    rootService.setActiveRoot(sessionId, projectA)
    release = coordinator.beginExecutionSession(sessionId)
    await delay(50)

    await writeFile(join(projectA, 'active-a.txt'), 'a')
    await writeFile(join(projectB, 'inactive-b.txt'), 'b')
    await delay(WorkspaceFilesystemWatcherDebounceMs + 120)

    const activeA = coordinator.consumeHintsForAgentTurn(
      { notifyExternalFilesystemTouches: () => undefined },
      projectA,
      sessionId,
    )
    const inactiveB = coordinator.consumeHintsForAgentTurn(
      { notifyExternalFilesystemTouches: () => undefined },
      projectB,
      sessionId,
    )
    assert.ok(activeA.workspaceFilesystemTouchHint?.includes('active-a.txt'))
    assert.equal(inactiveB.workspaceFilesystemTouchHint, null)

    rootService.setActiveRoot(sessionId, projectB)
    await delay(50)
    await writeFile(join(projectB, 'active-b.txt'), 'b')
    await delay(WorkspaceFilesystemWatcherDebounceMs + 120)

    const activeB = coordinator.consumeHintsForAgentTurn(
      { notifyExternalFilesystemTouches: () => undefined },
      projectB,
      sessionId,
    )
    assert.ok(activeB.workspaceFilesystemTouchHint?.includes('active-b.txt'))
  } finally {
    release?.()
    coordinator.dispose()
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(projectA, { recursive: true, force: true })
    await rm(projectB, { recursive: true, force: true })
  }
})

test('WorkspaceAgentSignalsCoordinator keeps same-root touches isolated per execution session', async () => {
  const rootService = new WorkspaceRootService()
  const coordinator = createWorkspaceAgentSignalsCoordinator(rootService)
  const projectRoot = await mkdtemp(join(tmpdir(), 'velaros-agent-signals-shared-root-'))
  const sessionA = 'sess-shared-a'
  const sessionB = 'sess-shared-b'
  let releaseA: LooseOptional<() => void> = null
  let releaseB: LooseOptional<() => void> = null
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (nextSessionId: string) =>
      join(projectRoot, '.sessions', nextSessionId)
    storagePathService.getSessionWorkspaceDir = (nextSessionId: string) =>
      join(projectRoot, '.sessions', nextSessionId)

    coordinator.start()
    rootService.addRoot(sessionA, projectRoot)
    rootService.addRoot(sessionB, projectRoot)
    releaseA = coordinator.beginExecutionSession(sessionA)
    releaseB = coordinator.beginExecutionSession(sessionB)

    await writeFile(join(projectRoot, 'shared.txt'), 'shared')
    await delay(WorkspaceFilesystemWatcherDebounceMs + 120)

    const sessionAHints = coordinator.consumeHintsForAgentTurn(
      { notifyExternalFilesystemTouches: () => undefined },
      projectRoot,
      sessionA,
    )
    const sessionBHints = coordinator.consumeHintsForAgentTurn(
      { notifyExternalFilesystemTouches: () => undefined },
      projectRoot,
      sessionB,
    )

    assert.ok(sessionAHints.workspaceFilesystemTouchHint?.includes('shared.txt'))
    assert.ok(sessionBHints.workspaceFilesystemTouchHint?.includes('shared.txt'))
  } finally {
    releaseA?.()
    releaseB?.()
    coordinator.dispose()
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(projectRoot, { recursive: true, force: true })
  }
})

test('WorkspaceAgentSignalsCoordinator keeps shared root watcher until last session holder is gone', async () => {
  const rootService = new WorkspaceRootService()
  const coordinator = createWorkspaceAgentSignalsCoordinator(rootService)
  const projectRoot = await mkdtemp(join(tmpdir(), 'velaros-agent-signals-shared-release-'))
  const sessionA = 'sess-release-a'
  const sessionB = 'sess-release-b'
  let releaseA: LooseOptional<() => void> = null
  let releaseB: LooseOptional<() => void> = null
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (nextSessionId: string) =>
      join(projectRoot, '.sessions', nextSessionId)
    storagePathService.getSessionWorkspaceDir = (nextSessionId: string) =>
      join(projectRoot, '.sessions', nextSessionId)

    coordinator.start()
    rootService.addRoot(sessionA, projectRoot)
    rootService.addRoot(sessionB, projectRoot)
    releaseA = coordinator.beginExecutionSession(sessionA)
    releaseB = coordinator.beginExecutionSession(sessionB)
    await delay(50)

    releaseA()
    releaseA = null
    await rootService.deleteSession(sessionA)
    await writeFile(join(projectRoot, 'still-watched-for-b.txt'), 'b')
    await delay(WorkspaceFilesystemWatcherDebounceMs + 120)

    const sessionBHints = coordinator.consumeHintsForAgentTurn(
      { notifyExternalFilesystemTouches: () => undefined },
      projectRoot,
      sessionB,
    )
    assert.ok(sessionBHints.workspaceFilesystemTouchHint?.includes('still-watched-for-b.txt'))

    releaseB()
    releaseB = null
    await rootService.deleteSession(sessionB)
    await writeFile(join(projectRoot, 'after-last-session.txt'), 'done')
    await delay(WorkspaceFilesystemWatcherDebounceMs + 120)

    const afterLastHolder = coordinator.consumeHintsForAgentTurn(
      { notifyExternalFilesystemTouches: () => undefined },
      projectRoot,
      sessionB,
    )
    assert.equal(afterLastHolder.workspaceFilesystemTouchHint, null)
  } finally {
    releaseA?.()
    releaseB?.()
    coordinator.dispose()
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(projectRoot, { recursive: true, force: true })
  }
})

test('WorkspaceAgentSignalsCoordinator ignores session-only workspace roots', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'velaros-agent-signals-session-only-'))
  const sessionId = 'sess-session-only'
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)
  let release: LooseOptional<() => void> = null
  let coordinator: LooseOptional<WorkspaceAgentSignalsCoordinator> = null

  try {
    storagePathService.getSessionWorkspacePath = (nextSessionId: string) =>
      join(workspaceRoot, nextSessionId)
    storagePathService.getSessionWorkspaceDir = (nextSessionId: string) =>
      join(workspaceRoot, nextSessionId)

    const rootService = new WorkspaceRootService()
    coordinator = createWorkspaceAgentSignalsCoordinator(rootService)
    const systemWorkspaceRoot = rootService.getSystemWorkspaceRootPath(sessionId)
    assert.ok(systemWorkspaceRoot)

    await mkdir(systemWorkspaceRoot, { recursive: true })
    coordinator.start()
    release = coordinator.beginExecutionSession(sessionId)

    await writeFile(join(systemWorkspaceRoot, 'system-only.txt'), 'system')
    await delay(WorkspaceFilesystemWatcherDebounceMs + 120)

    const hints = coordinator.consumeHintsForAgentTurn(
      { notifyExternalFilesystemTouches: () => undefined },
      systemWorkspaceRoot,
      sessionId,
    )
    assert.equal(hints.workspaceFilesystemTouchHint, null)
  } finally {
    release?.()
    coordinator?.dispose()
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(workspaceRoot, { recursive: true, force: true })
  }
})

test('Workbench editor snapshots surface through consumeHintsForAgentTurn', () => {
  const coordinator = createWorkspaceAgentSignalsCoordinator()
  coordinator.start()

  const root = resolve('/tmp/velaros-agent-signals-coordinator-test')
  coordinator.recordFromWorkbench({
    projectRoot: root,
    chatSessionId: 'sess-a',
    focusedRelativePath: 'src/file.ts',
    selection: { startLine: 2, endLine: 4, startColumn: 1, endColumn: 8 },
  })

  const hints = coordinator.consumeHintsForAgentTurn(
    { notifyExternalFilesystemTouches: () => {} },
    root,
    'sess-a',
  )

  assert.ok(hints.workspaceActiveEditorHint?.includes('src/file.ts'))
  assert.ok(hints.workspaceActiveEditorHint?.includes('2-4'))

  coordinator.dispose()
})

test('Workbench editor snapshots are isolated per chatSessionId', () => {
  const coordinator = createWorkspaceAgentSignalsCoordinator()
  coordinator.start()

  const root = resolve('/tmp/velaros-agent-signals-session-split-test')
  coordinator.recordFromWorkbench({
    projectRoot: root,
    chatSessionId: 'sess-a',
    focusedRelativePath: 'only-a.ts',
    selection: undefined,
  })

  const wrongSession = coordinator.consumeHintsForAgentTurn(
    { notifyExternalFilesystemTouches: () => {} },
    root,
    'sess-b',
  )

  assert.equal(wrongSession.workspaceActiveEditorHint, null)

  const rightSession = coordinator.consumeHintsForAgentTurn(
    { notifyExternalFilesystemTouches: () => {} },
    root,
    'sess-a',
  )

  assert.ok(rightSession.workspaceActiveEditorHint?.includes('only-a.ts'))

  coordinator.dispose()
})

test('WorkspaceAgentSignalsCoordinator includes scoped collaboration hints for active project root', () => {
  const collaborationCoordinator = new WorkspaceCollaborationCoordinator()
  const coordinator = createWorkspaceAgentSignalsCoordinator(
    new WorkspaceRootService(),
    collaborationCoordinator
  )
  const root = resolve('/tmp/velaros-agent-signals-collaboration-test')
  const actor = collaborationCoordinator.registerActor({
    actorId: 'agent-edit-1',
    kind: 'sub-agent',
    rootPath: root,
    sessionId: 'sess-a',
    model: 'coder-model',
    summary: 'editing git-safe collaboration paths',
  })
  const lease = collaborationCoordinator.tryAcquireLease({
    actorId: actor.actorId,
    rootPath: root,
    resourceKind: 'path-write',
    operation: 'edit collaboration coordinator',
    paths: [join(root, 'src/main/workspace/collaboration/Coordinator.ts')],
  })
  assert.equal(lease.ok, true)

  const hints = coordinator.consumeHintsForAgentTurn(
    { notifyExternalFilesystemTouches: () => {} },
    root,
    'sess-a',
  )

  assert.match(hints.workspaceCollaborationHint ?? '', /协作状态/)
  assert.match(hints.workspaceCollaborationHint ?? '', /agent-edit-1/)
  assert.match(hints.workspaceCollaborationHint ?? '', /不要执行 git switch\/checkout\/reset/)

  lease.lease.release()
  actor.complete()
  coordinator.dispose()
})
