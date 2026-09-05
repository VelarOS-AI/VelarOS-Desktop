import assert from 'node:assert/strict'

import { describe, mock, test } from 'bun:test'

import { readUserFacingErrorMessage } from '../../../../../src/shared/errors/UserFacingError'
import { IpcChannel } from '@velaros/ipc'

const handlers = new Map<string, () => unknown>()
mock.module('../../../../../src/main/ipc/Base', () => ({
  IpcEndpoint: class {
    public register(): void {
      this.registerHandlers()
    }
    protected registerHandlers(): void {}
    protected handleResult(channel: string, handler: () => unknown): void {
      handlers.set(channel, handler)
    }
  },
}))

const { MemoryIpc } = await import('../../../../../src/mods/memory/main/Ipc')

describe('Memory governance IPC capability', () => {
  test('a backend-only host reports localized unavailable for tree operations', () => {
    handlers.clear()
    new MemoryIpc(null, {} as never, {} as never, {} as never).register()
    for (const channel of [
      IpcChannel.Memory_GetTreeDiagnostics,
      IpcChannel.Memory_ConsolidateNow,
    ]) {
      assert.throws(handlers.get(channel)!, (error: unknown) => {
        assert.deepEqual(readUserFacingErrorMessage(error), {
          key: 'errors.memory.treeGovernanceUnavailable',
          params: undefined,
        })
        return true
      })
    }
  })

  test('an explicitly mounted tree keeps its diagnostics and manual consolidation routes', () => {
    handlers.clear()
    let consolidations = 0
    const diagnostics = { treeVersion: 7 }
    const summary = { state: 'committed' }
    const service = {
      getDiagnostics: () => diagnostics,
      runDreamNow: () => {
        consolidations += 1
        return summary
      },
    }
    new MemoryIpc(service as never, {} as never, {} as never, {} as never).register()
    assert.equal(handlers.get(IpcChannel.Memory_GetTreeDiagnostics)!(), diagnostics)
    assert.equal(handlers.get(IpcChannel.Memory_ConsolidateNow)!(), summary)
    assert.equal(consolidations, 1)
  })
})
