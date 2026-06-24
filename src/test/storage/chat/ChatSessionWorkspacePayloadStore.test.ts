/**
 * @test-meta
 * title: 聊天隐藏系统工作区载荷存储
 * summary: 持久化 · 聊天持久化：隐藏系统工作区载荷存储的读写、路径与存储契约。
 * area: storage
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { type Dirent, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import type { ChatSessionWorkspacePayloadSnapshot } from '@velaros/core/types'

import {
  ChatPayloadStore,
  PayloadRootDirectoryName,
} from '../../../main/storage/chat/PayloadStore'
import { storagePathService } from '../../../main/storage/core/PathService'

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

async function readPayloadTree(rootDir: string): Promise<Record<string, string>> {
  const root = join(rootDir, 'session-1', PayloadRootDirectoryName)
  const entries: Record<string, string> = {}

  async function walk(dir: string, prefix = ''): Promise<void> {
    const names = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of names) {
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name
      const absolutePath = join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(absolutePath, relativePath)
      } else if (entry.isFile()) {
        entries[relativePath] = await readFile(absolutePath, 'utf-8')
      }
    }
  }

  await walk(root)
  return Object.fromEntries(
    Object.entries(entries).sort(([left], [right]) => left.localeCompare(right))
  )
}

function readPayloadTreeSync(rootDir: string): Record<string, string> {
  const root = join(rootDir, 'session-1', PayloadRootDirectoryName)
  const entries: Record<string, string> = {}

  function walk(dir: string, prefix = ''): void {
    let names: Dirent[]
    try {
      names = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }

    for (const entry of names) {
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name
      const absolutePath = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(absolutePath, relativePath)
      } else if (entry.isFile()) {
        entries[relativePath] = readFileSync(absolutePath, 'utf-8')
      }
    }
  }

  walk(root)
  return Object.fromEntries(
    Object.entries(entries).sort(([left], [right]) => left.localeCompare(right))
  )
}

async function readPayloadMtimes(rootDir: string): Promise<Record<string, number>> {
  const root = join(rootDir, 'session-1', PayloadRootDirectoryName)
  const entries: Record<string, number> = {}

  async function walk(dir: string, prefix = ''): Promise<void> {
    const names = await readdir(dir, { withFileTypes: true }).catch(() => [])
    for (const entry of names) {
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name
      const absolutePath = join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(absolutePath, relativePath)
      } else if (entry.isFile()) {
        entries[relativePath] = (await stat(absolutePath)).mtimeMs
      }
    }
  }

  await walk(root)
  return Object.fromEntries(
    Object.entries(entries).sort(([left], [right]) => left.localeCompare(right))
  )
}

function readPayloadMtimesSync(rootDir: string): Record<string, number> {
  const root = join(rootDir, 'session-1', PayloadRootDirectoryName)
  const entries: Record<string, number> = {}

  function walk(dir: string, prefix = ''): void {
    let names: Dirent[]
    try {
      names = readdirSync(dir, { withFileTypes: true })
    } catch {
      return
    }

    for (const entry of names) {
      const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name
      const absolutePath = join(dir, entry.name)
      if (entry.isDirectory()) {
        walk(absolutePath, relativePath)
      } else if (entry.isFile()) {
        entries[relativePath] = statSync(absolutePath).mtimeMs
      }
    }
  }

  walk(root)
  return Object.fromEntries(
    Object.entries(entries).sort(([left], [right]) => left.localeCompare(right))
  )
}

function payloadSnapshot(
  sessionId: string,
  toolId: string,
  serializedResult: string
): ChatSessionWorkspacePayloadSnapshot {
  return {
    sessionId,
    userMessages: {},
    assistantMessages: {},
    toolResults: {
      [toolId]: {
        serializedResult,
        displayResult: { value: serializedResult },
      },
    },
  }
}

test('ChatPayloadStore saves, loads, and clears session payload files', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-payloads-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const store = new ChatPayloadStore()

    const snapshot: ChatSessionWorkspacePayloadSnapshot = {
      sessionId: 'session-1',
      userMessages: {
        'msg-1': {
          role: 'user',
          textBlocks: ['hello'],
          imageAttachments: [
            {
              id: 'img-1',
              kind: 'image',
              filename: 'demo.png',
              mediaType: 'image/png',
              data: 'base64',
              size: 4,
            },
          ],
          toolCalls: [],
        },
      },
      assistantMessages: {},
      toolResults: {
        'tool-1': {
          serializedResult: '{"stdout":"ok"}',
          displayResult: {
            stdout: 'ok',
          },
        },
      },
    }

    await store.saveSessionPayloads(snapshot)

    assert.deepEqual(await store.loadSessionPayloads('session-1'), snapshot)

    await store.saveSessionPayloads({
      sessionId: 'session-1',
      userMessages: {},
      assistantMessages: {},
      toolResults: {},
    })

    assert.deepEqual(await store.loadSessionPayloads('session-1'), {
      sessionId: 'session-1',
      userMessages: {},
      assistantMessages: {},
      toolResults: {},
    })
    assert.equal(existsSync(join(rootDir, 'session-1')), false)
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatPayloadStore read paths do not create empty session workspace directories', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-payloads-'))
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

    const store = new ChatPayloadStore()
    await store.loadSessionPayloads('session-missing')
    await store.loadToolPayload('session-missing', 'tool-call-missing')

    assert.deepEqual(await readdir(rootDir), [])
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatPayloadStore serializes async writes for the same session', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-payloads-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const store = new ChatPayloadStore()
    const firstEntered = createDeferred()
    const releaseFirst = createDeferred()
    let activeWrites = 0
    let maxActiveWrites = 0
    let writeCount = 0
    const originalWriteToolBlobs = (store as any).writeToolBlobs.bind(store)

    ;(store as any).writeToolBlobs = async (...args: unknown[]) => {
      activeWrites += 1
      maxActiveWrites = Math.max(maxActiveWrites, activeWrites)
      writeCount += 1
      if (writeCount === 1) {
        firstEntered.resolve()
        await releaseFirst.promise
      }
      try {
        return await originalWriteToolBlobs(...args)
      } finally {
        activeWrites -= 1
      }
    }

    const firstSave = store.saveSessionPayloads(payloadSnapshot('session-1', 'tool-1', 'one'))
    await firstEntered.promise
    const secondSave = store.saveSessionPayloads(payloadSnapshot('session-1', 'tool-2', 'two'))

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

test('ChatPayloadStore loads a single tool payload blob by storage key', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-payloads-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const store = new ChatPayloadStore()
    await store.saveSessionPayloads({
      sessionId: 'session-1',
      userMessages: {},
      assistantMessages: {},
      toolResults: {
        'tool-1': {
          serializedResult: '{"stdout":"single"}',
          displayResult: {
            stdout: 'single',
          },
          toolName: 'run_command',
        },
      },
    })

    assert.deepEqual(await store.loadToolPayload('session-1', 'tool-1'), {
      serializedResult: '{"stdout":"single"}',
      displayResult: {
        stdout: 'single',
      },
      toolName: 'run_command',
    })
    assert.equal(await store.loadToolPayload('session-1', 'missing-tool'), null)
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatPayloadStore saves and loads widget artifact blobs separately', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-payloads-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const store = new ChatPayloadStore()
    const snapshot: ChatSessionWorkspacePayloadSnapshot & {
      widgetArtifacts: Record<string, unknown>
    } = {
      sessionId: 'session-1',
      userMessages: {},
      assistantMessages: {},
      toolResults: {},
      widgetArtifacts: {
        'widget:call-1@v1': {
          artifactId: 'widget:call-1',
          versionId: 'v1',
          title: 'Demo Widget',
          htmlSource: '<div>demo</div>',
          compiledHtml: '<!doctype html><html><body><div>demo</div></body></html>',
          sessionId: 'session-1',
          workspaceContextId: 'workspace-context-1',
          createdFromMessageId: 'assistant-1',
          createdFromToolCallId: 'call-1',
          createdAt: 123,
        },
      },
    }

    await store.saveSessionPayloads(snapshot)

    const loaded = (await store.loadSessionPayloads('session-1')) as any
    assert.deepEqual(loaded.widgetArtifacts, snapshot.widgetArtifacts)

    const tree = await readPayloadTree(rootDir)
    assert.equal(
      Object.keys(tree).some((path) => path.startsWith('artifacts/widgets/')),
      true
    )
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatPayloadStore can preserve content-addressed tool payloads across renderer overwrites', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-payloads-'))
  const originalGetSessionWorkspacePath =
    storagePathService.getSessionWorkspacePath.bind(storagePathService)
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspacePath = (sessionId: string) => join(rootDir, sessionId)
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const store = new ChatPayloadStore()
    const serializedResult = '{"full":"payload"}'
    const hash = createHash('sha256').update(serializedResult).digest('hex')
    const payloadRef = `ctx-payload:session-1:${hash}`

    await store.saveSessionPayloads({
      sessionId: 'session-1',
      userMessages: {},
      assistantMessages: {},
      toolResults: {
        [payloadRef]: {
          serializedResult,
          displayResult: serializedResult,
          toolCallId: 'call_1',
          toolName: 'tool_find',
          payloadRef,
          hash,
        },
      },
    })

    await store.saveSessionPayloads(
      {
        sessionId: 'session-1',
        userMessages: {},
        assistantMessages: {},
        toolResults: {
          call_1: {
            serializedResult,
            displayResult: serializedResult,
          },
        },
      },
      { preserveContentAddressedToolResults: true }
    )

    const loaded = await store.loadSessionPayloads('session-1')
    assert.equal(
      loaded.toolResults[payloadRef]?.serializedResult,
      serializedResult
    )
    assert.equal(loaded.toolResults.call_1?.serializedResult, serializedResult)
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatPayloadStore skips async writes when normalized payload content is unchanged', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-payloads-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const store = new ChatPayloadStore()
    const snapshot: ChatSessionWorkspacePayloadSnapshot = {
      sessionId: 'session-1',
      userMessages: {
        'msg-1': {
          role: 'user',
          textBlocks: ['hello'],
          imageAttachments: [],
          toolCalls: [],
        },
      },
      assistantMessages: {},
      toolResults: {},
    }

    await withMockedNowAsync(1000, async (setNow) => {
      await store.saveSessionPayloads(snapshot)
      const firstTree = await readPayloadTree(rootDir)
      const firstMtimes = await readPayloadMtimes(rootDir)

      setNow(2000)
      await store.saveSessionPayloads(snapshot)
      const secondTree = await readPayloadTree(rootDir)
      const secondMtimes = await readPayloadMtimes(rootDir)

      assert.deepEqual(secondTree, firstTree)
      assert.deepEqual(secondMtimes, firstMtimes)

      setNow(3000)
      await store.saveSessionPayloads({
        ...snapshot,
        userMessages: {
          ...snapshot.userMessages,
          'msg-2': {
            role: 'user',
            textBlocks: ['new'],
            imageAttachments: [],
            toolCalls: [],
          },
        },
      })
      const changedTree = await readPayloadTree(rootDir)

      assert.notDeepEqual(changedTree, firstTree)
    })
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})

test('ChatPayloadStore skips sync writes when normalized payload content is unchanged', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-payloads-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const store = new ChatPayloadStore()
    const snapshot: ChatSessionWorkspacePayloadSnapshot = {
      sessionId: 'session-1',
      userMessages: {
        'msg-1': {
          role: 'user',
          textBlocks: ['hello'],
          imageAttachments: [],
          toolCalls: [],
        },
      },
      assistantMessages: {},
      toolResults: {},
    }

    withMockedNow(1000, (setNow) => {
      store.saveSessionPayloadsSync(snapshot)
      const firstTree = readPayloadTreeSync(rootDir)
      const firstMtimes = readPayloadMtimesSync(rootDir)

      setNow(2000)
      store.saveSessionPayloadsSync(snapshot)
      const secondTree = readPayloadTreeSync(rootDir)
      const secondMtimes = readPayloadMtimesSync(rootDir)

      assert.deepEqual(secondTree, firstTree)
      assert.deepEqual(secondMtimes, firstMtimes)

      setNow(3000)
      store.saveSessionPayloadsSync({
        ...snapshot,
        userMessages: {
          ...snapshot.userMessages,
          'msg-2': {
            role: 'user',
            textBlocks: ['new'],
            imageAttachments: [],
            toolCalls: [],
          },
        },
      })
      const changedTree = readPayloadTreeSync(rootDir)

      assert.notDeepEqual(changedTree, firstTree)
    })
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})
