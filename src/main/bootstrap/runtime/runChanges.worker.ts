import { resolve } from 'node:path'
import { parentPort, workerData } from 'node:worker_threads'

import { openSessionControl, type RuntimeSessionBinding } from '@velaros-ai/velaros'
import { localContextStorage } from '@velaros-ai/velaros/context/node'
import { isString } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import type { ConversationRunChangesProjection } from '../../../shared/conversation/ConversationRunChanges'

import { createConversationRunChanges } from '../../application/runtime/ConversationRunChanges'
import { createRunChangesPatchStore } from '../../infrastructure/storage/RunChangesPatchStore'

/** 独立只读控制仅持有原执行绑定与存储，不创建执行器或取得下一轮执行权。 */
const { sessionId, roots, dataDir, binding, runtimeDir } = workerData as {
  sessionId: string
  roots: Array<{ root: string; rootPath: string }>
  dataDir: string
  binding: RuntimeSessionBinding
  /** 会话运行目录：补丁目录与主进程读取端共用一个根。 */
  runtimeDir: string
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
const patches = isString(runtimeDir) && runtimeDir ? createRunChangesPatchStore(runtimeDir) : null
/** 补丁另存到盘上，投影只留引用；写盘失败就保留内联补丁，卡片不会因此变空。 */
async function archivePatches(
  projection: Nullable<ConversationRunChangesProjection>
): Promise<Nullable<ConversationRunChangesProjection>> {
  if (!projection) return projection
  if (!patches) return projection
  const entries = projection.projects.flatMap((project) =>
    project.files
      .filter((file) => file.patches.length > 0)
      .map((file) => ({ root: project.root, path: file.path, patches: file.patches }))
  )
  if (entries.length === 0) return projection
  const ref = sessionId + '/' + projection.runId
  if (!(await patches.write(ref, entries))) return projection
  return {
    ...projection,
    projects: projection.projects.map((project) => ({
      ...project,
      files: project.files.map((file) =>
        file.patches.length > 0 ? { ...file, patches: [], patchRef: ref } : file
      ),
    })),
  }
}
let tail = Promise.resolve()
/** 统一用 JSON 文本回传，主线程只做 JSON.parse，不经过结构化克隆反序列化。 */
function post(payload: { id: number; value?: unknown; error?: string }): void {
  try {
    parentPort!.postMessage(JSON.stringify(payload))
  } catch (error) {
    parentPort!.postMessage(JSON.stringify({ id: payload.id, error: AppError.getMessage(error) }))
  }
}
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
            post({ id: message.id })
            parentPort!.close()
            return
          case 'finish': {
            const projection = await track.finish(message.args.runId, message.args.collect)
            value = await archivePatches(projection)
            break
          }
          default:
            throw new AppError('VALIDATION', 'Unknown run changes operation')
        }
        post({ id: message.id, value })
      } catch (error) {
        post({ id: message.id, error: AppError.getMessage(error) })
      }
    })
  }
)
