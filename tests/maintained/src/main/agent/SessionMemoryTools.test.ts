import assert from 'node:assert/strict'
import { describe, test } from 'node:test'
import type { MemoryDomain } from '@velaros-ai/memory'
import type { MemoryStoreBackend } from '@velaros-ai/memory/backend'

import { createSessionMemoryToolApi } from '../../../../../src/main/agent/context/SessionMemoryTools'

function fixture() {
  let reads = 0
  let writes = 0
  let archives = 0
  const policy = { read: true, write: true }
  const controller = new AbortController()
  const backend = {
    descriptor: { id: 'files', verbs: ['capture', 'recall', 'get', 'archive', 'govern'] },
    captureBatch: async () => {
      writes++
      return { evidence: [{ id: 'saved' }], insertedCount: 1 }
    },
    recall: async () => {
      reads++
      return [{ id: 'existing', content: 'private content' }]
    },
    getItem: async () => {
      reads++
      return { id: 'existing', content: 'private content' }
    },
    archive: async () => {
      archives++
      return { archived: true }
    },
    governEvidenceEligibility: async () => ({ updated: true }),
    governSourceEligibility: async () => ({ updated: true }),
  } as unknown as MemoryStoreBackend
  const tree = {
    getTreeState: () => {
      reads++
      return { privateContent: 'tree' }
    },
  } as unknown as MemoryDomain
  const api = createSessionMemoryToolApi({
    memoryDomainService: tree,
    memoryStoreBackend: backend,
    isReadAllowed: () => policy.read,
    isWriteAllowed: () => policy.write,
    abortSignal: controller.signal,
  })
  return { api, backend, policy, controller, counts: () => ({ reads, writes, archives }) }
}

describe('session memory tools', () => {
  test('read and save controls stay independent and apply to the already-built tool API', async () => {
    const { api, policy, counts } = fixture()
    const evidence: Parameters<typeof api.captureEvidence>[0] = {
      sourceType: 'chat_message',
      trustLevel: 'user_stated',
      content: 'remember this',
    }
    policy.write = false
    assert.equal((await api.recall('existing')).length, 1)
    await assert.rejects(async () => api.captureEvidence(evidence), /暂停保存记忆/)
    policy.read = false
    await assert.rejects(async () => api.recall('existing'), /暂停使用已有记忆/)
    await assert.rejects(async () => api.getMemory('existing'), /暂停使用已有记忆/)
    await assert.rejects(async () => api.getTreeState(), /暂停使用已有记忆/)
    assert.deepEqual(counts(), { reads: 1, writes: 0, archives: 0 })
    // Forget/correction is available while the two acquisition paths are paused.
    await api.archiveMemory('existing')
    policy.write = true
    await api.captureEvidence(evidence)
    policy.read = true
    assert.equal((await api.getMemory('existing'))?.id, 'existing')
    assert.deepEqual(counts(), { reads: 2, writes: 1, archives: 1 })
  })

  test('a recall resolving after pause or stop cannot return memory content', async () => {
    for (const action of ['pause', 'stop'] as const) {
      const { api, backend, policy, controller } = fixture()
      let finish!: (items: Awaited<ReturnType<typeof backend.recall>>) => void
      backend.recall = () =>
        new Promise((resolve) => {
          finish = resolve
        })
      const pending = api.recall('private')
      if (action === 'pause') policy.read = false
      else controller.abort()
      finish([{ id: 'private' }] as Awaited<ReturnType<typeof backend.recall>>)
      await assert.rejects(async () => pending)
      await assert.rejects(async () => api.getMemory('private'))
      if (action === 'stop') {
        assert.throws(() => api.archiveMemory('private'))
        await assert.rejects(async () =>
          api.captureEvidence({
            sourceType: 'chat_message',
            trustLevel: 'user_stated',
            content: 'stopped task',
          })
        )
      }
    }
  })
})
