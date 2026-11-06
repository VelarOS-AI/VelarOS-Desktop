import { parentPort, workerData } from 'node:worker_threads'

import { createRuntime } from '@velaros-ai/velaros'
import { AppError } from '@velaros-ai/velaros/core/error'

import { createConversationRunChanges } from '../../application/runtime/ConversationRunChanges'

/** 独立只读追踪运行时不打开执行会话，不持有下一轮执行权。 */
const { sessionId, roots, dataDir } = workerData as {
  sessionId: string
  roots: Array<{ root: string; rootPath: string }>
  dataDir: string
}
const runtime = await createRuntime({
  dataDir,
  project: false,
  agents: false,
  search: false,
  memory: false,
  context: { maintenance: false },
})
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
          case 'ready':
            await track.ready(new AbortController().signal, (query) =>
              runtime.trace(sessionId, query)
            )
            break
          case 'capture':
            await track.capture(undefined, message.args)
            break
          case 'dispose':
            await runtime.close()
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
