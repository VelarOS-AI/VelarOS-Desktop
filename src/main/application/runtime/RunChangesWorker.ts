import type { Worker, WorkerOptions } from 'node:worker_threads'

import { isNumber, isString, Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

import type { ConversationRunChangesProjection } from '../../../shared/conversation/ConversationRunChanges'

import type {
  ConversationRunChangesApi,
  ConversationRunChangesTrack,
} from './ConversationRunChanges'

/** worker 回传的消息统一编码为 JSON 文本，主进程不做结构化克隆反序列化。 */
interface RunChangesWireMessage {
  id: number
  value?: unknown
  error?: string
}

function parseWireMessage(raw: unknown): Nullable<RunChangesWireMessage> {
  if (!isString(raw)) return null
  try {
    const value: unknown = JSON.parse(raw)
    if (!value || typeof value !== 'object') return null
    const record = value as { id?: unknown; value?: unknown; error?: unknown }
    if (!isNumber(record.id) || !Number.isFinite(record.id)) return null
    return {
      id: record.id,
      value: record.value,
      error: isString(record.error) ? record.error : undefined,
    }
  } catch (error) {
    Log.tag('ConversationRunChanges').debug('无法解码改动采集线程消息', { error })
    return null
  }
}

function terminateWorker(worker: Worker): Promise<void> {
  return worker.terminate().then(
    () => {},
    (error: unknown) => Log.tag('ConversationRunChanges').caught('改动采集线程终止失败', error)
  )
}

/** 等 worker 自行退出；超时才强制终止，避免终止与消息投递并发。 */
function waitForWorkerExit(target: Worker): Promise<void> {
  if (target.threadId === -1) return Promise.resolve()
  const timers = new TimerScope({ name: 'RunChangesWorkerExit' })
  return new Promise<void>((resolve) => {
    const finish = (): void => {
      timers.dispose()
      target.removeListener('exit', finish)
      resolve()
    }
    target.once('exit', finish)
    timers.after(2_000, () => {
      void terminateWorker(target).finally(finish)
    })
  })
}

/** 工作线程读取提交追踪、整理补丁；主进程只接收有界投影。 */
export function createWorkerRunChanges(
  startWorker: (options: WorkerOptions) => Worker,
  runtimeDir?: string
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
    const receive = (raw: unknown): void => {
      const message = parseWireMessage(raw)
      if (!message) {
        Log.tag('ConversationRunChanges').warn('改动采集线程消息无法解析')
        return
      }
      const receipt = pending.get(message.id)
      if (!receipt) return
      pending.delete(message.id)
      if (message.error) receipt.reject(new AppError('INTERNAL', message.error))
      else receipt.resolve(message.value)
    }
    const stop = (): void => {
      const target = worker
      if (!target) return
      target.removeListener('message', receive)
      void terminateWorker(target)
    }
    const call = (operation: string, args: unknown, signal?: AbortSignal): Promise<unknown> => {
      signal?.throwIfAborted()
      if (failure) return Promise.reject(failure)
      const id = ++sequence
      return new Promise((resolve, reject) => {
        const abort = (): void => {
          fail(signal?.reason ?? new AppError('CANCELLED', 'Run changes collection cancelled'))
          stop()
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
        worker.on('message', receive)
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
        const target = worker
        if (!target) return
        try {
          if (!failure) await call('dispose', null)
        } finally {
          target.removeListener('message', receive)
          worker = undefined
          await waitForWorkerExit(target)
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
