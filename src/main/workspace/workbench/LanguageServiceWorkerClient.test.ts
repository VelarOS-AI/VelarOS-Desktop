import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { describe, test } from 'node:test'

import type {
  WorkbenchLanguageServiceDiagnosticsResult,
  WorkbenchLanguageServiceRequest,
} from '@velaros/core/types'

import { WorkbenchLanguageServiceWorkerClient } from './LanguageServiceWorkerClient'
import type { WorkbenchLanguageServiceWorkerRequest } from './LanguageServiceWorkerProtocol'

class FakeLanguageServiceWorker extends EventEmitter {
  public readonly messages: WorkbenchLanguageServiceWorkerRequest[] = []
  public terminated = false

  public postMessage(message: WorkbenchLanguageServiceWorkerRequest): void {
    this.messages.push(message)
  }

  public async terminate(): Promise<number> {
    this.terminated = true
    return 0
  }
}

const diagnosticsRequest: WorkbenchLanguageServiceRequest = {
  projectRoot: '/workspace',
  path: 'src/index.ts',
  language: 'typescript',
  content: 'export const answer = 42',
  openFiles: [{ path: 'src/index.ts', content: 'export const answer = 42' }],
}

const diagnosticsResult: WorkbenchLanguageServiceDiagnosticsResult = {
  projectRoot: '/workspace',
  path: 'src/index.ts',
  diagnostics: [],
}

void describe('WorkbenchLanguageServiceWorkerClient', () => {
  void test('moves language service calls through the worker protocol', async () => {
    const worker = new FakeLanguageServiceWorker()
    const client = new WorkbenchLanguageServiceWorkerClient(() => worker)

    const pending = client.getDiagnostics(diagnosticsRequest)
    assert.equal(worker.messages.length, 1)
    assert.equal(worker.messages[0]?.operation, 'getDiagnostics')

    worker.emit('message', { id: worker.messages[0]?.id, result: diagnosticsResult })
    assert.deepEqual(await pending, diagnosticsResult)

    const synchronized = client.synchronizeProjectFile({
      projectRoot: '/workspace',
      path: 'src/index.ts',
      content: 'export const answer = 43',
    })
    assert.equal(worker.messages[1]?.operation, 'synchronizeProjectFile')
    worker.emit('message', { id: worker.messages[1]?.id, result: undefined })
    await synchronized

    await client.dispose()
    assert.equal(worker.terminated, true)
  })

  void test('coalesces identical in-flight diagnostics', async () => {
    const worker = new FakeLanguageServiceWorker()
    const client = new WorkbenchLanguageServiceWorkerClient(() => worker)

    const first = client.getDiagnostics(diagnosticsRequest)
    const second = client.getDiagnostics({
      ...diagnosticsRequest,
      openFiles: diagnosticsRequest.openFiles?.map((file) => ({ ...file })),
    })

    assert.equal(worker.messages.length, 1)
    worker.emit('message', { id: worker.messages[0]?.id, result: diagnosticsResult })
    assert.deepEqual(await Promise.all([first, second]), [diagnosticsResult, diagnosticsResult])
    await client.dispose()
  })

  void test('rejects pending calls and recreates the worker after a failure', async () => {
    const firstWorker = new FakeLanguageServiceWorker()
    const replacementWorker = new FakeLanguageServiceWorker()
    const workers = [firstWorker, replacementWorker]
    const client = new WorkbenchLanguageServiceWorkerClient(() => {
      const worker = workers.shift()
      assert.ok(worker)
      return worker
    })

    const failed = client.getDiagnostics(diagnosticsRequest)
    firstWorker.emit('error', new Error('worker crashed'))
    await assert.rejects(failed, /worker crashed/)

    const recovered = client.getDiagnostics(diagnosticsRequest)
    assert.equal(replacementWorker.messages.length, 1)
    replacementWorker.emit('message', {
      id: replacementWorker.messages[0]?.id,
      result: diagnosticsResult,
    })
    assert.deepEqual(await recovered, diagnosticsResult)
    await client.dispose()
  })
})
