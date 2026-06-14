/**
 * @test-meta
 * title: 活跃上下文存储
 * summary: 主进程 · 聊天：验证活跃上下文存储的核心行为与回归场景。
 * area: main
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { ActiveContextStore } from '../../../main/storage/chat/ActiveContextStore'
import { storagePathService } from '../../../main/storage/core/PathService'

const globalWithLog = globalThis as any

globalWithLog.Log ??= {
  tag: () => ({
    error: () => undefined,
    warn: () => undefined,
    info: () => undefined,
  }),
}
process.env.NODE_ENV = 'development'

type Deferred<T = void> = {
  promise: Promise<T>
  resolve: (value: T | PromiseLike<T>) => void
  reject: (reason?: unknown) => void
}

function createDeferred<T = void>(): Deferred<T> {
  let resolve!: Deferred<T>['resolve']
  let reject!: Deferred<T>['reject']
  const promise = new Promise<T>((promiseResolve, promiseReject) => {
    resolve = promiseResolve
    reject = promiseReject
  })
  return { promise, resolve, reject }
}

test('ActiveContextStore read paths do not create empty session workspace directories', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-active-context-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => {
      const dir = join(rootDir, sessionId)
      mkdirSync(dir, { recursive: true })
      return dir
    }

    const store = new ActiveContextStore()
    assert.deepEqual(await store.listActive('session-missing', { status: 'all' }), [])
    assert.deepEqual(await readdir(rootDir), [])
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ActiveContextStore deleteSession removes empty session workspace directories', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-active-context-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => {
      const dir = join(rootDir, sessionId)
      mkdirSync(dir, { recursive: true })
      return dir
    }

    const store = new ActiveContextStore()
    await store.upsert('session-active-context', {
      id: 'first',
      kind: 'plan',
      title: 'First',
      content: 'First content.',
    })
    await store.deleteSession('session-active-context')

    assert.deepEqual(await readdir(rootDir), [])
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ActiveContextStore serializes mutating writes for the same session', async () => {
  const store = new ActiveContextStore()
  const sessionId = `active-context-governance-${Date.now()}-serialized`
  const firstEntered = createDeferred()
  const releaseFirst = createDeferred()
  let activeWrites = 0
  let maxActiveWrites = 0
  let writeCount = 0
  const originalSaveArtifacts = (store as any).saveArtifacts.bind(store)

  ;(store as any).saveArtifacts = async (...args: unknown[]) => {
    activeWrites += 1
    maxActiveWrites = Math.max(maxActiveWrites, activeWrites)
    writeCount += 1
    if (writeCount === 1) {
      firstEntered.resolve()
      await releaseFirst.promise
    }
    try {
      return await originalSaveArtifacts(...args)
    } finally {
      activeWrites -= 1
    }
  }

  try {
    const first = store.upsert(sessionId, {
      id: 'first',
      kind: 'plan',
      title: 'First',
      content: 'First content.',
    })
    await firstEntered.promise
    const second = store.upsert(sessionId, {
      id: 'second',
      kind: 'decision',
      title: 'Second',
      content: 'Second content.',
    })

    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(maxActiveWrites, 1)

    releaseFirst.resolve()
    await Promise.all([first, second])
    assert.equal(maxActiveWrites, 1)

    const artifacts = await store.listActive(sessionId, { status: 'all' })
    assert.deepEqual(artifacts.map((artifact) => artifact.id).sort(), ['first', 'second'])
  } finally {
    await store.deleteSession(sessionId)
  }
})

test('ActiveContextStore suggests completing finished plans without mutating artifacts', async () => {
  const store = new ActiveContextStore()
  const sessionId = `active-context-governance-${Date.now()}-complete`
  const now = Date.now() + 1_000

  try {
    await store.upsert(sessionId, {
      id: 'active-plan',
      kind: 'plan',
      status: 'active',
      title: 'Complete Context OS plan',
      content: [
        '1. [completed] Build retrieval index',
        '2. [completed] Add debug diagnostics',
      ].join('\n'),
    })

    const report = await store.assessGovernance(sessionId, { now })
    const artifacts = await store.listActive(sessionId, { status: 'active' })

    assert.equal(report.suggestions[0]?.action, 'suggest-complete')
    assert.equal(report.suggestions[0]?.artifactId, 'active-plan')
    assert.equal(artifacts[0]?.status, 'active')
  } finally {
    await store.deleteSession(sessionId)
  }
})

test('ActiveContextStore suggests archiving old duplicates and completed artifacts', async () => {
  const store = new ActiveContextStore()
  const sessionId = `active-context-governance-${Date.now()}-archive`

  try {
    await store.upsert(sessionId, {
      id: 'decision-old',
      kind: 'decision',
      status: 'active',
      title: 'Use Context OS',
      content: 'Old duplicate decision.',
    })
    await store.upsert(sessionId, {
      id: 'decision-new',
      kind: 'decision',
      status: 'active',
      title: 'Use Context OS',
      content: 'Newer duplicate decision.',
    })
    await store.upsert(sessionId, {
      id: 'completed-plan',
      kind: 'plan',
      status: 'completed',
      title: 'Finished work',
      content: 'Finished.',
    })

    const report = await store.assessGovernance(sessionId, {
      now: Date.now() + 10_000,
      completedArchiveAfterMs: 1,
    })

    assert.equal(
      report.suggestions.some(
        (suggestion) =>
          suggestion.artifactId === 'decision-old' &&
          suggestion.action === 'suggest-archive'
      ),
      true
    )
    assert.equal(
      report.suggestions.some(
        (suggestion) =>
          suggestion.artifactId === 'completed-plan' &&
          suggestion.action === 'suggest-archive'
      ),
      true
    )
  } finally {
    await store.deleteSession(sessionId)
  }
})

test('ActiveContextStore applies and suppresses governance decisions', async () => {
  const store = new ActiveContextStore()
  const sessionId = `active-context-governance-${Date.now()}-decisions`

  try {
    await store.upsert(sessionId, {
      id: 'finished-plan',
      kind: 'plan',
      status: 'active',
      title: 'Finished plan',
      content: '1. [completed] Ship Context OS governance',
    })
    await store.upsert(sessionId, {
      id: 'old-decision',
      kind: 'decision',
      status: 'active',
      title: 'Duplicate decision',
      content: 'Old.',
    })
    await store.upsert(sessionId, {
      id: 'new-decision',
      kind: 'decision',
      status: 'active',
      title: 'Duplicate decision',
      content: 'New.',
    })

    const initialReport = await store.assessGovernance(sessionId, { now: Date.now() + 1_000 })
    const completeSuggestion = initialReport.suggestions.find(
      (suggestion) => suggestion.artifactId === 'finished-plan'
    )
    const archiveSuggestion = initialReport.suggestions.find(
      (suggestion) => suggestion.artifactId === 'old-decision'
    )

    assert.ok(completeSuggestion)
    assert.ok(archiveSuggestion)

    const completedResult = await store.applyGovernanceDecision(sessionId, {
      suggestionId: completeSuggestion.id,
      artifactId: completeSuggestion.artifactId,
      action: completeSuggestion.action,
      decision: 'accept',
    })
    assert.equal(completedResult.artifact?.status, 'completed')

    const rejectedResult = await store.applyGovernanceDecision(sessionId, {
      suggestionId: archiveSuggestion.id,
      artifactId: archiveSuggestion.artifactId,
      action: archiveSuggestion.action,
      decision: 'reject',
    })
    assert.equal(
      rejectedResult.report.suggestions.some(
        (suggestion) => suggestion.id === archiveSuggestion.id
      ),
      false
    )

    const allArtifacts = await store.listActive(sessionId, { status: 'all' })
    assert.equal(
      allArtifacts.find((artifact) => artifact.id === 'finished-plan')?.status,
      'completed'
    )
    assert.equal(
      allArtifacts.find((artifact) => artifact.id === 'old-decision')?.status,
      'active'
    )
  } finally {
    await store.deleteSession(sessionId)
  }
})
