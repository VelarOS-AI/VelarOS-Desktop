/**
 * @test-meta
 * title: 聊天会话状态存储
 * summary: 持久化 · 聊天持久化：聊天会话状态存储的写入去重契约。
 * area: storage
 */
import '../../../shared/extensions'

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { ChatSessionStateFileName, ChatStateStore } from '../../../main/storage/chat/StateStore'
import { storagePathService } from '../../../main/storage/core/PathService'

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

test('ChatStateStore skips async writes when session state data is unchanged', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-chat-state-'))
  const originalGetSessionWorkspaceDir =
    storagePathService.getSessionWorkspaceDir.bind(storagePathService)

  try {
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const store = new ChatStateStore()
    const filePath = join(rootDir, 'session-1', ChatSessionStateFileName)
    const data = JSON.stringify({ id: 'session-1', messages: [] })

    await withMockedNowAsync(1000, async (setNow) => {
      await store.saveSession('session-1', data)
      const firstRaw = await readFile(filePath, 'utf-8')

      setNow(2000)
      await store.saveSession('session-1', data)
      const secondRaw = await readFile(filePath, 'utf-8')

      assert.equal(secondRaw, firstRaw)

      setNow(3000)
      await store.saveSession('session-1', JSON.stringify({ id: 'session-1', messages: ['new'] }))
      const changedRaw = await readFile(filePath, 'utf-8')

      assert.notEqual(changedRaw, firstRaw)
    })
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
    storagePathService.getSessionWorkspaceDir = (sessionId: string) => join(rootDir, sessionId)

    const store = new ChatStateStore()
    const filePath = join(rootDir, 'session-1', ChatSessionStateFileName)
    const data = JSON.stringify({ id: 'session-1', messages: [] })

    withMockedNow(1000, (setNow) => {
      store.saveSessionSync('session-1', data)
      const firstRaw = readFileSync(filePath, 'utf-8')

      setNow(2000)
      store.saveSessionSync('session-1', data)
      const secondRaw = readFileSync(filePath, 'utf-8')

      assert.equal(secondRaw, firstRaw)

      setNow(3000)
      store.saveSessionSync('session-1', JSON.stringify({ id: 'session-1', messages: ['new'] }))
      const changedRaw = readFileSync(filePath, 'utf-8')

      assert.notEqual(changedRaw, firstRaw)
    })
  } finally {
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})
