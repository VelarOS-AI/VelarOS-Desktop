/**
 * @test-meta
 * title: 聊天会话状态存储
 * summary: 持久化 · 聊天持久化：聊天会话状态存储的写入去重契约。
 * area: storage
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import type { ChatMessage, ChatSessionStateSaveSnapshot } from '@velaros/core/types'

import {
  ChatSessionStateFileName,
  ChatStateStore,
  ChatWorkerThreadsFileName,
  MessageChunkDirectoryName,
  WorkerThreadDetailDirectoryName,
} from '../../../main/storage/chat/StateStore'
import { storagePathService } from '../../../main/storage/core/PathService'

function sessionDir(rootDir: string, sessionId: string): string {
  return join(rootDir, 'sessions', sessionId)
}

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

function message(index: number, prefix = 'msg'): ChatMessage {
  return {
    id: `${prefix}-${index}`,
    role: index % 2 === 0 ? 'user' : 'assistant',
    blocks: [
      {
        type: 'text',
        text: `${prefix} message ${index}`,
      },
    ],
    timestamp: index,
  }
}

function workspaceContextMetadata(
  contextId = 'ctx-session-1',
  title = 'Session 1',
  updatedAt = 0
): Record<string, unknown> {
  return {
    id: contextId,
    title,
    space: 'project',
    rootPath: null,
    createdAt: 1,
    updatedAt,
    status: 'idle',
    activeBranchId: 'branch-main',
    messages: [],
    messagePaging: null,
    branches: [
      {
        id: 'branch-main',
        name: 'main',
        parentBranchId: null,
        forkedFromCheckpointId: null,
        createdAt: 1,
        updatedAt: 1,
        worktreePath: null,
        state: null,
      },
    ],
  }
}

function sessionDataWithIdentity(
  sessionId: string,
  count: number,
  kind: 'chat' | 'dev' = 'chat'
): ChatSessionStateSaveSnapshot {
  return sessionSnapshot(count, {
    sessionId,
    title: sessionId,
    kind,
    messagePrefix: sessionId,
  })
}

function branchSessionData(activeCount: number, branchCount: number): ChatSessionStateSaveSnapshot {
  const snapshot = sessionSnapshot(activeCount)
  const archivedBranch = {
    id: 'branch-archived',
    name: 'archived',
    parentBranchId: 'branch-main',
    forkedFromCheckpointId: null,
    createdAt: 2,
    updatedAt: 2,
    worktreePath: null,
    state: {
      messages: [],
      messagePaging: null,
      messageRunMarkers: [],
      trace: [],
      turnContexts: [],
      checkpoints: { checkpoints: [], activeCheckpointId: null },
      headSnapshot: null,
      workspaceSnapshot: { roots: [] },
      workspaceCheckpointId: null,
    },
  }
  return {
    ...snapshot,
    session: {
      ...snapshot.session,
      branches: [
        ...((snapshot.session.branches as unknown[]) ?? []),
        archivedBranch,
      ],
      workspaceContexts: ((snapshot.session.workspaceContexts as Array<Record<string, unknown>>) ?? [])
        .map((context) => ({
          ...context,
          branches: [
            ...((context.branches as unknown[]) ?? []),
            archivedBranch,
          ],
        })),
    },
    timelines: [
      ...snapshot.timelines,
      {
        key: 'branch:branch-archived',
        messages: Array.from({ length: branchCount }, (_, index) => message(index, 'branch-msg')),
        messagePaging: null,
      },
      {
        key: 'workspace:ctx-session-1:branch:branch-archived',
        messages: Array.from({ length: branchCount }, (_, index) => message(index, 'branch-msg')),
        messagePaging: null,
      },
    ],
  }
}

function sessionData(count: number): ChatSessionStateSaveSnapshot {
  return sessionSnapshot(count)
}

function sessionSnapshot(
  count: number,
  options: {
    sessionId?: string
    title?: string
    kind?: 'chat' | 'dev'
    messagePrefix?: string
  } = {}
): ChatSessionStateSaveSnapshot {
  const sessionId = options.sessionId ?? 'session-1'
  const title = options.title ?? 'Session 1'
  const messagePrefix = options.messagePrefix ?? 'msg'
  const contextId = `ctx-${sessionId}`
  const messages = Array.from({ length: count }, (_, index) => message(index, messagePrefix))
  return {
    version: 4,
    session: {
      id: sessionId,
      kind: options.kind ?? 'chat',
      title,
      updatedAt: count,
      activeBranchId: 'branch-main',
      activeWorkspaceContextId: contextId,
      messages: [],
      messagePaging: null,
      branches: [
        {
          id: 'branch-main',
          name: 'main',
          parentBranchId: null,
          forkedFromCheckpointId: null,
          createdAt: 1,
          updatedAt: 1,
          worktreePath: null,
          state: null,
        },
      ],
      workspaceContexts: [workspaceContextMetadata(contextId, title, count)],
    },
    timelines: [
      {
        key: 'branch:branch-main',
        messages,
        messagePaging: null,
      },
      {
        key: `workspace:${contextId}:branch:branch-main`,
        messages,
        messagePaging: null,
      },
    ],
  }
}

function workerThreadSessionSnapshot(): ChatSessionStateSaveSnapshot {
  return {
    ...sessionSnapshot(1),
    workerThreads: [
      {
        threadId: 'thread-1',
        taskId: 'task-1',
        nodeId: 'discover',
        title: '探索上下文',
        agentName: 'Scout',
        roleId: 'operator',
        phase: 'researching',
        status: 'completed',
        workspaceTarget: null,
        dag: null,
        subagentType: null,
        mode: null,
        model: null,
        startedAt: 10,
        updatedAt: 20,
        input: null,
        output: 'thread output',
        summary: 'thread summary',
        error: null,
        messages: [message(1, 'thread-message')],
      },
    ],
  }
}

async function listChunkFiles(rootDir: string): Promise<string[]> {
  const root = join(sessionDir(rootDir, 'session-1'), MessageChunkDirectoryName)
  const files: string[] = []

  async function walk(dir: string, prefix = ''): Promise<void> {
    const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of entries) {
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name
      const path = join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(path, relativePath)
      } else if (entry.isFile()) {
        files.push(relativePath)
      }
    }
  }

  await walk(root)
  return files.sort()
}

async function writeLegacyV3Manifest(
  rootDir: string,
  sessionId: string,
  messageCount: number
): Promise<void> {
  const dir = sessionDir(rootDir, sessionId)
  await mkdir(join(dir, MessageChunkDirectoryName, 'legacy'), { recursive: true })
  await writeFile(
    join(dir, 'manifest-v3.json'),
    `${JSON.stringifyPretty({
      version: 4,
      savedAt: 1000,
      sessionId,
      activeTimelineKey: 'branch:branch-main',
      chunkSize: 64,
      timelines: [
        {
          key: 'branch:branch-main',
          messageCount,
          chunks: [
            {
              id: '00000000',
              start: 0,
              end: messageCount,
              count: messageCount,
              hash: 'legacy',
            },
          ],
        },
      ],
      session: {
        id: sessionId,
        title: 'Legacy v3',
        updatedAt: 1000,
        messages: [],
        activeBranchId: 'branch-main',
        branches: [
          {
            id: 'branch-main',
            name: 'main',
            parentBranchId: null,
            forkedFromCheckpointId: null,
            createdAt: 1,
            updatedAt: 1,
            worktreePath: null,
            state: null,
          },
        ],
      },
    })}\n`
  )
  await writeFile(
    join(dir, MessageChunkDirectoryName, 'legacy', '00000000.json'),
    `${JSON.stringifyPretty({
      version: 1,
      sessionId,
      timelineKey: 'branch:branch-main',
      chunkId: '00000000',
      start: 0,
      end: messageCount,
      messages: Array.from({ length: messageCount }, (_, index) => message(index, 'legacy')),
    })}\n`
  )
  await mkdir(join(rootDir, 'sessions'), { recursive: true })
  await writeFile(
    join(rootDir, 'sessions', 'active-session-v1.json'),
    `${JSON.stringifyPretty({
      version: 1,
      activeSessionId: sessionId,
      updatedAt: 1000,
    })}\n`
  )
}

async function writeMalformedV4ManifestWithoutWorkspaceContext(
  rootDir: string,
  sessionId: string,
  messageCount: number
): Promise<void> {
  const dir = sessionDir(rootDir, sessionId)
  await mkdir(join(dir, MessageChunkDirectoryName, 'branch%3Abranch-main'), { recursive: true })
  await writeFile(
    join(dir, ChatSessionStateFileName),
    `${JSON.stringifyPretty({
      version: 4,
      savedAt: 1000,
      sessionId,
      activeTimelineKey: 'branch:branch-main',
      chunkSize: 64,
      timelines: [
        {
          key: 'branch:branch-main',
          messageCount,
          chunks: [
            {
              id: '00000000',
              start: 0,
              end: messageCount,
              count: messageCount,
              hash: 'legacy',
            },
          ],
        },
      ],
      session: {
        id: sessionId,
        title: 'Malformed v4',
        updatedAt: 1000,
        messages: [],
        activeBranchId: 'branch-main',
        branches: [
          {
            id: 'branch-main',
            name: 'main',
            parentBranchId: null,
            forkedFromCheckpointId: null,
            createdAt: 1,
            updatedAt: 1,
            worktreePath: null,
            state: null,
          },
        ],
      },
    })}\n`
  )
  await writeFile(
    join(dir, MessageChunkDirectoryName, 'branch%3Abranch-main', '00000000.json'),
    `${JSON.stringifyPretty({
      version: 1,
      sessionId,
      timelineKey: 'branch:branch-main',
      chunkId: '00000000',
      start: 0,
      end: messageCount,
      messages: Array.from({ length: messageCount }, (_, index) => message(index, 'malformed')),
    })}\n`
  )
  await mkdir(join(rootDir, 'sessions'), { recursive: true })
  await writeFile(
    join(rootDir, 'sessions', 'active-session-v1.json'),
    `${JSON.stringifyPretty({
      version: 1,
      activeSessionId: sessionId,
      updatedAt: 1000,
    })}\n`
  )
}

async function writeV4ManifestWithEmbeddedWorkerThreads(
  rootDir: string,
  sessionId: string
): Promise<void> {
  const dir = sessionDir(rootDir, sessionId)
  await mkdir(dir, { recursive: true })
  await writeFile(
    join(dir, ChatSessionStateFileName),
    `${JSON.stringifyPretty({
      version: 4,
      savedAt: 1000,
      sessionId,
      activeTimelineKey: 'branch:branch-main',
      chunkSize: 64,
      timelines: [
        {
          key: 'branch:branch-main',
          messageCount: 0,
          chunks: [],
        },
      ],
      session: {
        id: sessionId,
        title: 'Embedded worker threads',
        createdAt: 1000,
        updatedAt: 1000,
        activeBranchId: 'branch-main',
        activeWorkspaceContextId: 'ctx-alpha',
        messages: [],
        branches: [
          {
            id: 'branch-main',
            name: 'main',
            parentBranchId: null,
            forkedFromCheckpointId: null,
            createdAt: 1,
            updatedAt: 1,
            worktreePath: null,
            state: null,
          },
        ],
        workspaceContexts: [
          {
            id: 'ctx-alpha',
            title: 'alpha',
            space: 'project',
            rootPath: '/repo-alpha',
            createdAt: 1000,
            updatedAt: 1000,
            activeBranchId: 'branch-main',
            branches: [],
          },
        ],
        workerThreads: [
          {
            threadId: 'thread-embedded',
            workspaceContextId: 'ctx-alpha',
            title: 'Embedded worker',
            output: 'embedded output',
            messages: [message(1, 'embedded-thread')],
          },
        ],
      },
    })}\n`
  )
}

function withMockedNow<T>(initialNow: number, run: (setNow: (next: number) => void) => T): T {
  const originalNow = Date.now
  let now = initialNow
  Date.now = (): number => now

  try {
    return run((next: number): void => {
      now = next
    })
  } finally {
    Date.now = originalNow
  }
}

async function withMockedNowAsync<T>(
  initialNow: number,
  run: (setNow: (next: number) => void) => Promise<T>
): Promise<T> {
  const originalNow = Date.now
  let now = initialNow
  Date.now = (): number => now

  try {
    return await run((next: number): void => {
      now = next
    })
  } finally {
    Date.now = originalNow
  }
}

test('ChatStateStore writes schema v4 manifests for isolated workspace contexts', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)

    const store = new ChatStateStore()
    await store.saveSession('session-1', sessionSnapshot(2), { activeSessionId: 'session-1' })

    const manifestPath = join(sessionDir(rootDir, 'session-1'), 'manifest-v4.json')
    const manifest = JSON.parse(await readFile(manifestPath, 'utf-8')) as {
      version: number
      session: { workspaceContexts?: unknown[]; activeWorkspaceContextId?: unknown }
    }

    assert.equal(ChatSessionStateFileName, 'manifest-v4.json')
    assert.equal(manifest.version, 4)
    assert.ok(Array.isArray(manifest.session.workspaceContexts))
    assert.equal(typeof manifest.session.activeWorkspaceContextId, 'string')
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore persists independent workspace context timelines', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getRootDir = () => rootDir
    storagePathService.getSessionWorkspacePath = (sessionId: string) =>
      sessionDir(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)

    const snapshot: ChatSessionStateSaveSnapshot = {
      version: 4,
      session: {
        id: 'session-1',
        title: 'Session 1',
        updatedAt: 10,
        activeBranchId: 'branch-main',
        activeWorkspaceContextId: 'ctx-alpha',
        messages: [],
        messagePaging: null,
        branches: [
          {
            id: 'branch-main',
            name: 'main',
            parentBranchId: null,
            forkedFromCheckpointId: null,
            createdAt: 1,
            updatedAt: 1,
            worktreePath: null,
            state: null,
          },
        ],
        workspaceContexts: [
          {
            id: 'ctx-alpha',
            title: 'alpha',
            space: 'project',
            rootPath: '/repo-alpha',
            createdAt: 1,
            updatedAt: 10,
            activeBranchId: 'branch-main',
            messages: [],
            messagePaging: null,
            branches: [
              {
                id: 'branch-main',
                name: 'main',
                parentBranchId: null,
                forkedFromCheckpointId: null,
                createdAt: 1,
                updatedAt: 1,
                worktreePath: null,
                state: null,
              },
            ],
          },
          {
            id: 'ctx-beta',
            title: 'beta',
            space: 'project',
            rootPath: '/repo-beta',
            createdAt: 2,
            updatedAt: 10,
            activeBranchId: 'branch-main',
            messages: [],
            messagePaging: null,
            branches: [
              {
                id: 'branch-main',
                name: 'main',
                parentBranchId: null,
                forkedFromCheckpointId: null,
                createdAt: 2,
                updatedAt: 2,
                worktreePath: null,
                state: null,
              },
            ],
          },
        ],
      },
      timelines: [
        {
          key: 'branch:branch-main',
          messages: [message(1, 'active-alpha')],
          messagePaging: null,
        },
        {
          key: 'workspace:ctx-alpha:branch:branch-main',
          messages: [message(1, 'alpha')],
          messagePaging: null,
        },
        {
          key: 'workspace:ctx-beta:branch:branch-main',
          messages: [message(1, 'beta')],
          messagePaging: null,
        },
      ],
    }

    const store = new ChatStateStore()
    await store.saveSession('session-1', snapshot, { activeSessionId: 'session-1' })

    const [entry] = await store.loadAllSessions()
    const restored = JSON.parse(entry.data) as {
      messages: ChatMessage[]
      workspaceContexts: Array<{
        id: string
        messages: ChatMessage[]
        rootPath: string
      }>
    }

    assert.equal(restored.messages[0]?.id, 'active-alpha-1')
    assert.deepEqual(
      restored.workspaceContexts.map((context) => [
        context.id,
        context.rootPath,
        context.messages[0]?.id,
      ]),
      [
        ['ctx-alpha', '/repo-alpha', 'alpha-1'],
        ['ctx-beta', '/repo-beta', 'beta-1'],
      ]
    )
  } finally {
    storagePathService.getRootDir = originalGetRootDir
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore pages older messages from the requested workspace context timeline', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getRootDir = () => rootDir
    storagePathService.getSessionWorkspacePath = (sessionId: string) =>
      sessionDir(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)

    const branch = {
      id: 'branch-main',
      name: 'main',
      parentBranchId: null,
      forkedFromCheckpointId: null,
      createdAt: 1,
      updatedAt: 1,
      worktreePath: null,
      state: null,
    }
    const store = new ChatStateStore()
    await store.saveSession('session-1', {
      version: 4,
      session: {
        id: 'session-1',
        title: 'Session 1',
        updatedAt: 100,
        activeBranchId: 'branch-main',
        activeWorkspaceContextId: 'ctx-alpha',
        messages: [],
        messagePaging: null,
        branches: [branch],
        workspaceContexts: [
          {
            id: 'ctx-alpha',
            title: 'alpha',
            space: 'project',
            rootPath: '/repo-alpha',
            createdAt: 1,
            updatedAt: 100,
            activeBranchId: 'branch-main',
            messagePaging: { loadedFromIndex: 70, totalCount: 90 },
            branches: [branch],
          },
          {
            id: 'ctx-beta',
            title: 'beta',
            space: 'project',
            rootPath: '/repo-beta',
            createdAt: 2,
            updatedAt: 100,
            activeBranchId: 'branch-main',
            messagePaging: { loadedFromIndex: 70, totalCount: 90 },
            branches: [branch],
          },
        ],
      },
      timelines: [
        {
          key: 'branch:branch-main',
          messages: Array.from({ length: 90 }, (_, index) => message(index, 'active-alpha')),
          messagePaging: null,
        },
        {
          key: 'workspace:ctx-alpha:branch:branch-main',
          messages: Array.from({ length: 90 }, (_, index) => message(index, 'alpha')),
          messagePaging: null,
        },
        {
          key: 'workspace:ctx-beta:branch:branch-main',
          messages: Array.from({ length: 90 }, (_, index) => message(index, 'beta')),
          messagePaging: null,
        },
      ],
    })

    const older = await store.loadOlderMessages(
      'session-1',
      70,
      40,
      'branch-main',
      'ctx-beta'
    )

    assert.equal(older.loadedFromIndex, 30)
    assert.equal(older.messages[0]?.id, 'beta-30')
    assert.equal(older.messages.at(-1)?.id, 'beta-69')
    assert.equal(older.hasMore, true)
  } finally {
    storagePathService.getRootDir = originalGetRootDir
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore hides legacy schema v3 sessions from startup restore', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getRootDir = () => rootDir
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)
    await writeLegacyV3Manifest(rootDir, 'session-legacy', 1)

    const store = new ChatStateStore()
    const startup = await store.loadStartupSessionState()
    const all = await store.loadAllSessions()

    assert.equal(startup.activeEntry, null)
    assert.equal(startup.sessionCount, 0)
    assert.deepEqual(all, [])
  } finally {
    storagePathService.getRootDir = originalGetRootDir
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore hides malformed v4 sessions without isolated workspace context metadata', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getRootDir = () => rootDir
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)
    await writeMalformedV4ManifestWithoutWorkspaceContext(rootDir, 'session-malformed', 1)

    const store = new ChatStateStore()
    const startup = await store.loadStartupSessionState()
    const all = await store.loadAllSessions()

    assert.equal(startup.activeEntry, null)
    assert.equal(startup.sessionCount, 0)
    assert.deepEqual(all, [])
  } finally {
    storagePathService.getRootDir = originalGetRootDir
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore rejects v4 saves without isolated workspace context metadata', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)

    const store = new ChatStateStore()
    const snapshot = sessionSnapshot(1)
    const {
      activeWorkspaceContextId: _activeWorkspaceContextId,
      workspaceContexts: _workspaceContexts,
      ...session
    } = snapshot.session

    await store.saveSession('session-1', {
      ...snapshot,
      session,
    })

    const manifest = await readFile(
      join(sessionDir(rootDir, 'session-1'), ChatSessionStateFileName),
      'utf-8'
    ).catch(() => null)
    assert.equal(manifest, null)
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore skips async writes when session state data is unchanged', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)

    const store = new ChatStateStore()
    const filePath = join(sessionDir(rootDir, 'session-1'), ChatSessionStateFileName)
    const data = sessionData(1)

    await withMockedNowAsync(1000, async (setNow) => {
      await store.saveSession('session-1', data)
      const firstRaw = await readFile(filePath, 'utf-8')

      setNow(2000)
      await store.saveSession('session-1', data)
      const secondRaw = await readFile(filePath, 'utf-8')

      assert.equal(secondRaw, firstRaw)

      setNow(3000)
      await store.saveSession('session-1', sessionData(2))
      const changedRaw = await readFile(filePath, 'utf-8')

      assert.notEqual(changedRaw, firstRaw)
    })
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore does not read message chunks when unchanged async save can be skipped', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)

    const store = new ChatStateStore()
    const data = sessionData(130)
    await store.saveSession('session-1', data)

    let readChunkCount = 0
    const originalReadChunkFile = (store as any).readChunkFile.bind(store)
    ;(store as any).readChunkFile = async (...args: unknown[]) => {
      readChunkCount += 1
      return originalReadChunkFile(...args)
    }

    await store.saveSession('session-1', data)

    assert.equal(readChunkCount, 0)
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore serializes async writes for the same session', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)

    const store = new ChatStateStore()
    const firstEntered = createDeferred()
    const releaseFirst = createDeferred()
    let activeWrites = 0
    let maxActiveWrites = 0
    let writeCount = 0
    const originalWriteChangedChunks = (store as any).writeChangedChunks.bind(store)

    ;(store as any).writeChangedChunks = async (...args: unknown[]) => {
      activeWrites += 1
      maxActiveWrites = Math.max(maxActiveWrites, activeWrites)
      writeCount += 1
      if (writeCount === 1) {
        firstEntered.resolve()
        await releaseFirst.promise
      }
      try {
        return await originalWriteChangedChunks(...args)
      } finally {
        activeWrites -= 1
      }
    }

    const firstSave = store.saveSession('session-1', sessionSnapshot(4))
    await firstEntered.promise
    const secondSave = store.saveSession('session-1', sessionSnapshot(5))

    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(maxActiveWrites, 1)

    releaseFirst.resolve()
    await Promise.all([firstSave, secondSave])
    assert.equal(maxActiveWrites, 1)
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore skips sync writes when session state data is unchanged', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)

    const store = new ChatStateStore()
    const filePath = join(sessionDir(rootDir, 'session-1'), ChatSessionStateFileName)
    const data = sessionData(1)

    withMockedNow(1000, (setNow) => {
      store.saveSessionSync('session-1', data)
      const firstRaw = readFileSync(filePath, 'utf-8')

      setNow(2000)
      store.saveSessionSync('session-1', data)
      const secondRaw = readFileSync(filePath, 'utf-8')

      assert.equal(secondRaw, firstRaw)

      setNow(3000)
      store.saveSessionSync('session-1', sessionData(2))
      const changedRaw = readFileSync(filePath, 'utf-8')

      assert.notEqual(changedRaw, firstRaw)
    })
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore restores latest message window and loads older messages from chunks', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => sessionDir(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)
    storagePathService.getRootDir = () => rootDir

    const store = new ChatStateStore()
    await store.saveSession('session-1', sessionData(130))

    const chunkFiles = await listChunkFiles(rootDir)
    const chunkNames = chunkFiles.map((name) => name.split('/').at(-1))
    assert.equal(new Set(chunkFiles.map((name) => name.split('/').at(0))).size, 2)
    assert.deepEqual(chunkNames.sort(), [
      '00000000.json',
      '00000000.json',
      '00000064.json',
      '00000064.json',
      '00000128.json',
      '00000128.json',
    ])

    const [entry] = await store.loadAllSessions()
    assert.ok(entry)
    const restored = JSON.parse(entry.data) as { messages: ChatMessage[]; messagePaging: any }

    assert.equal(restored.messages.length, 60)
    assert.equal(restored.messages[0].id, 'msg-70')
    assert.deepEqual(restored.messagePaging, { loadedFromIndex: 70, totalCount: 130 })

    const older = await store.loadOlderMessages('session-1', 70, 40)
    assert.equal(older.loadedFromIndex, 30)
    assert.equal(older.messages[0].id, 'msg-30')
    assert.equal(older.messages.at(-1)?.id, 'msg-69')
    assert.equal(older.hasMore, true)
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    storagePathService.getRootDir = originalGetRootDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore read paths do not create empty session workspace directories', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)

  try {
    storagePathService.getRootDir = () => rootDir

    const store = new ChatStateStore()
    await store.loadSessionMessages('session-missing')
    await store.loadOlderMessages('session-missing', 10, 5)
    await store.loadSessionContextSnapshot('session-missing')

    const sessionDirs = await readdir(join(rootDir, 'sessions')).catch(() => [])
    assert.deepEqual(sessionDirs, [])
  } finally {
    storagePathService.getRootDir = originalGetRootDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore startup hydrate restores only the latest active session window', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)
    storagePathService.getRootDir = () => rootDir

    const store = new ChatStateStore()
    await store.saveSession('session-old', sessionData(3))
    await store.saveSession('session-active', branchSessionData(130, 95), {
      activeSessionId: 'session-active',
    })

    const startup = await store.loadStartupSessionState()

    assert.equal(startup.activeEntry?.sessionId, 'session-active')
    assert.equal(startup.sessionCount, 2)

    const restored = JSON.parse(startup.activeEntry?.data ?? '{}') as {
      messages: ChatMessage[]
      messagePaging: any
      branches: Array<{ id: string; state: any }>
    }
    const archived = restored.branches.find((branch) => branch.id === 'branch-archived')

    assert.equal(restored.messages.length, 60)
    assert.equal(restored.messages[0].id, 'msg-70')
    assert.deepEqual(restored.messagePaging, { loadedFromIndex: 70, totalCount: 130 })
    assert.ok(archived?.state)
    assert.deepEqual(archived.state.messages, [])
    assert.equal(archived.state.messagePaging, null)
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    storagePathService.getRootDir = originalGetRootDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore startup hydrate prefers the last active session over newer dev sessions', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)
    storagePathService.getRootDir = () => rootDir

    const store = new ChatStateStore()
    await store.saveSession('session-chat', sessionDataWithIdentity('session-chat', 3), {
      activeSessionId: 'session-chat',
    })
    await store.saveSession('session-dev', sessionDataWithIdentity('session-dev', 9, 'dev'), {
      activeSessionId: 'session-chat',
    })

    const startup = await store.loadStartupSessionState()

    assert.equal(startup.activeEntry?.sessionId, 'session-chat')
    assert.equal(startup.sessionCount, 2)
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    storagePathService.getRootDir = originalGetRootDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore startup hydrate does not infer an active session from legacy manifests', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)
    storagePathService.getRootDir = () => rootDir

    const store = new ChatStateStore()
    await store.saveSession('session-chat', sessionDataWithIdentity('session-chat', 3))
    await store.saveSession('session-dev', sessionDataWithIdentity('session-dev', 0, 'dev'))

    const startup = await store.loadStartupSessionState()

    assert.equal(startup.activeEntry, null)
    assert.equal(startup.sessionCount, 2)
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    storagePathService.getRootDir = originalGetRootDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore saves renderer split session snapshots', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)
    storagePathService.getRootDir = () => rootDir

    const store = new ChatStateStore()
    await store.saveSession('session-1', sessionSnapshot(90))

    const [entry] = await store.loadAllSessions()
    assert.ok(entry)
    const restored = JSON.parse(entry.data) as {
      messages: ChatMessage[]
      messagePaging: any
      branches: Array<{ id: string; state: any }>
    }

    assert.equal(restored.messages.length, 60)
    assert.equal(restored.messages[0].id, 'msg-30')
    assert.deepEqual(restored.messagePaging, { loadedFromIndex: 30, totalCount: 90 })
    assert.deepEqual(restored.branches[0], {
      id: 'branch-main',
      name: 'main',
      parentBranchId: null,
      forkedFromCheckpointId: null,
      createdAt: 1,
      updatedAt: 1,
      worktreePath: null,
      state: null,
    })
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    storagePathService.getRootDir = originalGetRootDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore stores worker thread summaries separately and lazy-loads details', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)
    storagePathService.getRootDir = () => rootDir

    const store = new ChatStateStore()
    await store.saveSession('session-1', workerThreadSessionSnapshot())

    const baseDir = sessionDir(rootDir, 'session-1')
    const manifest = JSON.parse(
      await readFile(join(baseDir, ChatSessionStateFileName), 'utf-8')
    ) as { session: { workerThreads?: unknown } }
    const summaryFile = JSON.parse(
      await readFile(join(baseDir, ChatWorkerThreadsFileName), 'utf-8')
    ) as { workerThreads: Array<{ threadId: string; messages: unknown[] }> }
    const detailFileNames = await readdir(join(baseDir, WorkerThreadDetailDirectoryName))
    const detailFile = JSON.parse(
      await readFile(join(baseDir, WorkerThreadDetailDirectoryName, detailFileNames[0]!), 'utf-8')
    ) as { workerThread: { threadId: string; messages: ChatMessage[] } }

    assert.equal('workerThreads' in manifest.session, false)
    assert.equal(summaryFile.workerThreads[0]?.threadId, 'thread-1')
    assert.deepEqual(summaryFile.workerThreads[0]?.messages, [])
    assert.equal(detailFile.workerThread.threadId, 'thread-1')
    assert.equal(detailFile.workerThread.messages[0]?.id, 'thread-message-1')

    const [entry] = await store.loadAllSessions()
    assert.ok(entry)
    const restored = JSON.parse(entry.data) as {
      workerThreads: Array<{ threadId: string; messages: ChatMessage[] }>
    }

    assert.equal(restored.workerThreads[0]?.threadId, 'thread-1')
    assert.deepEqual(restored.workerThreads[0]?.messages, [])

    const detail = await store.loadWorkerThreadDetail('session-1', 'thread-1')

    assert.equal(detail?.threadId, 'thread-1')
    assert.equal((detail?.messages as ChatMessage[] | undefined)?.[0]?.id, 'thread-message-1')
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    storagePathService.getRootDir = originalGetRootDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore stores worker thread details per workspace context', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)
    storagePathService.getRootDir = () => rootDir

    const store = new ChatStateStore()
    await store.saveSession('session-1', {
      ...sessionSnapshot(1),
      session: {
        ...sessionSnapshot(1).session,
        activeWorkspaceContextId: 'ctx-alpha',
        workspaceContexts: [
          {
            id: 'ctx-alpha',
            title: 'alpha',
            space: 'project',
            rootPath: '/repo-alpha',
            createdAt: 1,
            updatedAt: 10,
            activeBranchId: 'branch-main',
            branches: [],
          },
          {
            id: 'ctx-beta',
            title: 'beta',
            space: 'project',
            rootPath: '/repo-beta',
            createdAt: 2,
            updatedAt: 10,
            activeBranchId: 'branch-main',
            branches: [],
          },
        ],
      },
      workerThreads: [
        {
          workspaceContextId: 'ctx-alpha',
          threadId: 'thread-shared',
          title: 'Alpha worker',
          output: 'alpha output',
          messages: [message(1, 'alpha-thread')],
        },
        {
          workspaceContextId: 'ctx-beta',
          threadId: 'thread-shared',
          title: 'Beta worker',
          output: 'beta output',
          messages: [message(1, 'beta-thread')],
        },
      ],
    })

    const alphaDetail = await store.loadWorkerThreadDetail(
      'session-1',
      'thread-shared',
      'ctx-alpha'
    )
    const betaDetail = await store.loadWorkerThreadDetail(
      'session-1',
      'thread-shared',
      'ctx-beta'
    )
    const [entry] = await store.loadAllSessions()
    assert.ok(entry)
    const restored = JSON.parse(entry.data) as {
      workerThreads: Array<{ output: string }>
      workspaceContexts: Array<{
        id: string
        workerThreads?: Array<{ threadId: string; output: string; messages: unknown[] }>
      }>
    }

    assert.equal(alphaDetail?.output, 'alpha output')
    assert.equal((alphaDetail?.messages as ChatMessage[] | undefined)?.[0]?.id, 'alpha-thread-1')
    assert.equal(betaDetail?.output, 'beta output')
    assert.equal((betaDetail?.messages as ChatMessage[] | undefined)?.[0]?.id, 'beta-thread-1')
    assert.deepEqual(
      restored.workspaceContexts.map((context) => [
        context.id,
        context.workerThreads?.[0]?.threadId,
        context.workerThreads?.[0]?.output,
        context.workerThreads?.[0]?.messages,
      ]),
      [
        ['ctx-alpha', 'thread-shared', 'alpha output', []],
        ['ctx-beta', 'thread-shared', 'beta output', []],
      ]
    )
    assert.deepEqual(
      restored.workerThreads.map((thread) => thread.output),
      ['alpha output']
    )
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    storagePathService.getRootDir = originalGetRootDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore does not fall back from scoped worker thread detail to legacy unscoped files', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)

    const store = new ChatStateStore()
    const baseDir = sessionDir(rootDir, 'session-1')
    await mkdir(join(baseDir, WorkerThreadDetailDirectoryName), { recursive: true })
    await writeFile(
      join(
        baseDir,
        WorkerThreadDetailDirectoryName,
        `${(store as any).hashJson('thread-shared')}.json`
      ),
      `${JSON.stringifyPretty({
        version: 1,
        sessionId: 'session-1',
        threadId: 'thread-shared',
        workerThread: {
          threadId: 'thread-shared',
          output: 'legacy unscoped output',
          messages: [message(1, 'legacy-thread')],
        },
      })}\n`
    )

    const scopedDetail = await store.loadWorkerThreadDetail(
      'session-1',
      'thread-shared',
      'ctx-alpha'
    )
    const unscopedDetail = await store.loadWorkerThreadDetail('session-1', 'thread-shared')

    assert.equal(scopedDetail, null)
    assert.equal(unscopedDetail, null)
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore ignores worker thread records embedded in session manifests', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getRootDir = () => rootDir
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)
    await writeV4ManifestWithEmbeddedWorkerThreads(rootDir, 'session-embedded-workers')

    const store = new ChatStateStore()
    const entries = await store.loadAllSessions()
    const detail = await store.loadWorkerThreadDetail(
      'session-embedded-workers',
      'thread-embedded',
      'ctx-alpha'
    )

    assert.equal(entries.length, 1)
    const restored = JSON.parse(entries[0]!.data) as {
      workerThreads?: unknown[]
      workspaceContexts?: Array<{ workerThreads?: unknown[] }>
    }
    assert.deepEqual(restored.workerThreads, [])
    assert.deepEqual(restored.workspaceContexts?.[0]?.workerThreads, undefined)
    assert.equal(detail, null)
  } finally {
    storagePathService.getRootDir = originalGetRootDir
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore loads sessions from hashed workspace directories', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)

  try {
    storagePathService.getRootDir = () => rootDir

    const store = new ChatStateStore()
    await store.saveSession('session-real-id', {
      ...sessionSnapshot(3),
      session: {
        ...sessionSnapshot(3).session,
        id: 'session-real-id',
        title: 'Hashed session',
      },
    })
    await mkdir(join(rootDir, 'sessions', 'session-empty-no-manifest'), { recursive: true })

    const entries = await store.loadAllSessions()
    assert.equal(entries.length, 1)
    assert.equal(entries[0]?.sessionId, 'session-real-id')

    const restored = JSON.parse(entries[0]!.data) as { id: string; title: string; messages: ChatMessage[] }
    assert.equal(restored.id, 'session-real-id')
    assert.equal(restored.title, 'Hashed session')
    assert.equal(restored.messages.length, 3)
  } finally {
    storagePathService.getRootDir = originalGetRootDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore ignores async empty snapshots over existing messages', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)
    storagePathService.getRootDir = () => rootDir

    const store = new ChatStateStore()
    await store.saveSession('session-1', sessionSnapshot(4))
    await store.saveSession('session-1', {
      ...sessionSnapshot(0),
      session: {
        ...sessionSnapshot(0).session,
        title: 'empty overwrite',
        updatedAt: 999,
      },
    })
    await store.saveSession('session-1', {
      ...sessionSnapshot(0),
      session: {
        ...sessionSnapshot(0).session,
        activeBranchId: 'branch-fresh',
        title: 'empty partial overwrite',
        updatedAt: 1000,
      },
      timelines: [
        {
          key: 'branch:branch-fresh',
          messages: [],
          messagePaging: { loadedFromIndex: 4, totalCount: 4 },
        },
      ],
    })

    const [entry] = await store.loadAllSessions()
    assert.ok(entry)
    const restored = JSON.parse(entry.data) as { title: string; messages: ChatMessage[] }
    assert.equal(restored.title, 'Session 1')
    assert.equal(restored.messages.length, 4)
    assert.equal(restored.messages[0]?.id, 'msg-0')
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    storagePathService.getRootDir = originalGetRootDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore ignores sync empty snapshots over existing messages', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)
    storagePathService.getRootDir = () => rootDir

    const store = new ChatStateStore()
    store.saveSessionSync('session-1', sessionSnapshot(4))
    store.saveSessionSync('session-1', {
      ...sessionSnapshot(0),
      session: {
        ...sessionSnapshot(0).session,
        title: 'empty overwrite',
        updatedAt: 999,
      },
    })

    const [entry] = await store.loadAllSessions()
    assert.ok(entry)
    const restored = JSON.parse(entry.data) as { title: string; messages: ChatMessage[] }
    assert.equal(restored.title, 'Session 1')
    assert.equal(restored.messages.length, 4)
    assert.equal(restored.messages[0]?.id, 'msg-0')
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    storagePathService.getRootDir = originalGetRootDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore chunks archived branch states and pages them by branch id', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => sessionDir(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)
    storagePathService.getRootDir = () => rootDir

    const store = new ChatStateStore()
    await store.saveSession('session-1', branchSessionData(130, 95))

    const chunkNames = await listChunkFiles(rootDir)
    assert.equal(chunkNames.length, 10)

    const [entry] = await store.loadAllSessions()
    assert.ok(entry)
    const manifestPath = join(sessionDir(rootDir, 'session-1'), ChatSessionStateFileName)
    const firstManifest = await readFile(manifestPath, 'utf-8')
    const restored = JSON.parse(entry.data) as {
      messages: ChatMessage[]
      messagePaging: any
      branches: Array<{ id: string; state: any }>
    }
    const archived = restored.branches.find((branch) => branch.id === 'branch-archived')

    assert.equal(restored.messages.length, 60)
    assert.deepEqual(restored.messagePaging, { loadedFromIndex: 70, totalCount: 130 })
    assert.ok(archived?.state)
    assert.equal(archived.state.messages.length, 60)
    assert.equal(archived.state.messages[0].id, 'branch-msg-35')
    assert.deepEqual(archived.state.messagePaging, { loadedFromIndex: 35, totalCount: 95 })

    const older = await store.loadOlderMessages('session-1', 35, 20, 'branch-archived')
    assert.equal(older.loadedFromIndex, 16)
    assert.equal(older.messages[0].id, 'branch-msg-16')
    assert.equal(older.messages.at(-1)?.id, 'branch-msg-34')
    assert.equal(older.hasMore, true)

    assert.deepEqual(await store.loadOlderMessages('session-1', 35, 20, 'missing-branch'), {
      messages: [],
      loadedFromIndex: 35,
      hasMore: false,
    })

    await store.saveSession('session-1', branchSessionData(130, 95))
    assert.equal(await readFile(manifestPath, 'utf-8'), firstManifest)
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    storagePathService.getRootDir = originalGetRootDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatStateStore only loads existing messages for partial timelines during split saves', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)
  const originalGetRootDir = storagePathService.getRootDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => sessionDir(rootDir, sessionId)
    storagePathService.getRootDir = () => rootDir

    const store = new ChatStateStore()
    await store.saveSession('session-1', branchSessionData(130, 95))

    const loadedTimelineKeys: string[] = []
    const originalLoadMessageRange = (store as any).loadMessageRange.bind(store)
    ;(store as any).loadMessageRange = async (
      manifest: unknown,
      timeline: { key: string },
      start: number,
      end: number
    ) => {
      loadedTimelineKeys.push(timeline.key)
      return originalLoadMessageRange(manifest, timeline, start, end)
    }

    await store.saveSession('session-1', {
      version: 4,
      session: {
        ...sessionSnapshot(130).session,
        branches: [
          {
            id: 'branch-main',
            name: 'main',
            parentBranchId: null,
            forkedFromCheckpointId: null,
            createdAt: 1,
            updatedAt: 1,
            worktreePath: null,
            state: null,
          },
          {
            id: 'branch-archived',
            name: 'archived',
            parentBranchId: 'branch-main',
            forkedFromCheckpointId: null,
            createdAt: 2,
            updatedAt: 2,
            worktreePath: null,
            state: {
              messages: [],
              messagePaging: null,
              messageRunMarkers: [],
              trace: [],
              turnContexts: [],
              checkpoints: { checkpoints: [], activeCheckpointId: null },
              headSnapshot: null,
              workspaceSnapshot: { roots: [] },
              workspaceCheckpointId: null,
            },
          },
        ],
      },
      timelines: [
        {
          key: 'branch:branch-main',
          messages: Array.from({ length: 130 }, (_, index) => message(index)),
          messagePaging: null,
        },
        {
          key: 'branch:branch-archived',
          messages: Array.from({ length: 60 }, (_, index) => message(index + 35, 'branch-msg')),
          messagePaging: { loadedFromIndex: 35, totalCount: 95 },
        },
      ],
    })

    assert.deepEqual(loadedTimelineKeys, ['branch:branch-archived'])
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    storagePathService.getRootDir = originalGetRootDir
    await rm(rootDir, { recursive: true, force: true })
  }
})
