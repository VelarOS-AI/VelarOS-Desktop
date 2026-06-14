/**
 * @test-meta
 * title: 上下文检索索引存储
 * summary: 主进程 · 聊天：验证检索索引源指纹读取不会并发重复递归扫描 payload 目录。
 * area: main
 */
import assert from 'node:assert/strict'
import { mkdirSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { ChatContextRetrievalIndexFileStore } from '../../../main/storage/chat/ContextRetrievalIndexStore'
import { storagePathService } from '../../../main/storage/core/PathService'

test('ChatContextRetrievalIndexFileStore deduplicates concurrent source fingerprint reads', async () => {
  const store = new ChatContextRetrievalIndexFileStore()
  let directoryFingerprintReads = 0
  let releaseFingerprint!: () => void
  const fingerprintGate = new Promise<void>((resolve) => {
    releaseFingerprint = resolve
  })

  ;(store as any).readFileMtimeMs = async () => 1
  ;(store as any).readDirectoryMtimeMs = async () => 2
  ;(store as any).readDirectoryFingerprint = async () => {
    directoryFingerprintReads += 1
    await fingerprintGate
    return 'payload-fingerprint'
  }

  const first = (store as any).readSourceFingerprint('session-index')
  const second = (store as any).readSourceFingerprint('session-index')
  await Promise.resolve()

  assert.equal(directoryFingerprintReads, 1)

  releaseFingerprint()
  assert.deepEqual(await Promise.all([first, second]), [
    {
      stateMtimeMs: 1,
      payloadMtimeMs: 2,
      payloadFingerprint: 'payload-fingerprint',
    },
    {
      stateMtimeMs: 1,
      payloadMtimeMs: 2,
      payloadFingerprint: 'payload-fingerprint',
    },
  ])
})

test('ChatContextRetrievalIndexFileStore read diagnostics do not create empty session workspaces', async () => {
  const rootDir = await mkdtemp(join(tmpdir(), 'vela-context-index-'))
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

    const store = new ChatContextRetrievalIndexFileStore()
    await store.loadFresh('session-missing')
    await store.getDiagnostics('session-missing')

    assert.deepEqual(await readdir(rootDir), [])
  } finally {
    storagePathService.getSessionWorkspacePath = originalGetSessionWorkspacePath
    storagePathService.getSessionWorkspaceDir = originalGetSessionWorkspaceDir
    await rm(rootDir, { recursive: true, force: true })
  }
})
