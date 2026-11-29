import { resolve } from 'node:path'
import { parentPort, workerData } from 'node:worker_threads'

import { openSessionControl, type RuntimeSessionBinding } from '@velaros-ai/velaros'
import { localContextStorage } from '@velaros-ai/velaros/context/node'
import { AppError } from '@velaros-ai/velaros/core/error'

import { createConversationRunChanges } from '../../application/runtime/ConversationRunChanges'

/** 独立只读控制仅持有原执行绑定与存储，不创建执行器或取得下一轮执行权。 */
const { sessionId, roots, dataDir, binding } = workerData as {
  sessionId: string
  roots: Array<{ root: string; rootPath: string }>
  dataDir: string
  binding: RuntimeSessionBinding
}
const storage = localContextStorage({ path: resolve(dataDir, 'context.sqlite') })
const control = await openSessionControl({ sessionId, storage, binding }).catch(
  async (error: unknown) => {
    try {
      await storage.close()
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        'Trace control initialization and cleanup failed.'
      )
    }
    throw error
  }
)
const track = createConversationRunChanges().beginMany(sessionId, roots)
let tail = Promise.resolve()
parentPort!.on(
  'message',
  (message: {
    id: number
    operation: string
    args: { runId: Nullable<string>; collect: boolean; turnIds?: string[] }
  }) => {
    tail = tail.then(async () => {
      try {
        let value: unknown
        switch (message.operation) {
          case 'ready': {
            const branches = await control.traceBranches()
            const sessions = [sessionId, ...branches.map((branch) => branch.sessionId)]
            const checkpoints = new Map(
              await Promise.all(
                sessions.map(async (id) => {
                  const snapshot = await storage.selectSnapshot(id, [{ latest: true }])
                  return [id, snapshot?.records[0]?.sequence ?? 0] as const
                })
              )
            )
            await track.ready(
              new AbortController().signal,
              (query) => control.trace(query),
              undefined,
              checkpoints
            )
            break
          }
          case 'capture':
            await track.capture(undefined, message.args)
            break
          case 'dispose':
            await control.close()
            parentPort!.postMessage({ id: message.id })
            parentPort!.close()
            return
          case 'finish':
            value = await track.finish(message.args.runId, message.args.collect)
            break
          default:
            throw new AppError('VALIDATION', 'Unknown run changes operation')
        }
        parentPort!.postMessage({ id: message.id, value })
      } catch (error) {
        parentPort!.postMessage({ id: message.id, error: AppError.getMessage(error) })
      }
    })
  }
)
