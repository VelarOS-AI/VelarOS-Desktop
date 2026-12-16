import type { Worker, WorkerOptions } from 'node:worker_threads'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import type { ConversationRunChangesProjection } from '../../../shared/conversation/ConversationRunChanges'

import type {
  ConversationRunChangesApi,
  ConversationRunChangesTrack,
} from './ConversationRunChanges'

/** 工作线程读取提交追踪、整理补丁；主进程只接收有界投影。 */
export function createWorkerRunChanges(
  startWorker: (options: WorkerOptions) => Worker,
  runtimeDir: string
): ConversationRunChangesApi {
  const begin: ConversationRunChangesApi['beginMany'] = (sessionId, roots) => {
    let worker: Worker | undefined
    let sequence = 0
    let failure: unknown
    const pending = new Map<
      number,
      { resolve(value: unknown): void; reject(error: unknown): void }
    >()
    const fail = (error: unknown): void => {
      failure = error
      for (const receipt of pending.values()) receipt.reject(error)
      pending.clear()
    }
    const call = (operation: string, args: unknown, signal?: AbortSignal): Promise<unknown> => {
      signal?.throwIfAborted()
      if (failure) return Promise.reject(failure)
      const id = ++sequence
      return new Promise((resolve, reject) => {
        const abort = (): void => {
          fail(signal?.reason ?? new AppError('CANCELLED', 'Run changes collection cancelled'))
          void worker?.terminate()
        }
        signal?.addEventListener('abort', abort, { once: true })
        pending.set(id, {
          resolve: (value) => {
            signal?.removeEventListener('abort', abort)
            resolve(value)
          },
          reject: (error) => {
            signal?.removeEventListener('abort', abort)
            reject(error)
          },
        })
        try {
          worker!.postMessage({ id, operation, args })
        } catch (error) {
          Log.tag('ConversationRunChanges').warn('改动采集线程消息发送失败', { error })
          fail(error)
        }
      })
    }
    const track: ConversationRunChangesTrack = {
      ready: async (signal, _read, context) => {
        if (!context || !roots.length) return
        worker = startWorker({
          workerData: {
            sessionId,
            roots,
            dataDir: context.dataDir,
            binding: context.binding,
            runtimeDir,
          },
        })
        worker.on('message', (message: { id: number; value?: unknown; error?: string }) => {
          const receipt = pending.get(message.id)
          pending.delete(message.id)
          if (message.error) receipt?.reject(new AppError('INTERNAL', message.error))
          else receipt?.resolve(message.value)
        })
        worker.on('error', fail)
        worker.on('exit', (code) =>
          fail(new AppError('CLOSED', `Run changes worker exited: ${code}`))
        )
        await call('ready', null, signal)
      },
      capture: async (signal, scope) => {
        if (worker) await call('capture', scope, signal)
      },
      finish: async (runId, collect, signal) =>
        worker
          ? ((await call(
              'finish',
              { runId, collect },
              signal
            )) as Nullable<ConversationRunChangesProjection>)
          : null,
      dispose: async () => {
        if (!worker) return
        try {
          if (!failure) await call('dispose', null)
        } finally {
          await worker.terminate()
          worker = undefined
        }
      },
    }
    return track
  }
  return {
    beginMany: begin,
    begin: (sessionId, root, rootPath) => begin(sessionId, [{ root, rootPath }]),
  }
}
