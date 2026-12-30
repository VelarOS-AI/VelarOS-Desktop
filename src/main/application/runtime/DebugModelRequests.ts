import { Log } from '@velaros-ai/velaros/core'
import {
  type ModelDriver,
  modelRequestDispatcher,
  modelRequestEncoder,
} from '@velaros-ai/velaros/model'

interface RequestSnapshot {
  sessionId: string
  contextId: string
  body: string
}

interface DebugModelRequestsApi {
  /** 仅包装本次开启调试的工作驱动，不改变模型排队、计量或取消。 */
  wrap(driver: ModelDriver, sessionId: string, contextId: string): ModelDriver
  /** 仅在原会话、上下文与派发身份全部匹配时返回。 */
  read(sessionId: string, contextId: string, requestId: string): string | undefined
  /** 删除会话或关闭应用时释放正文。 */
  clear(sessionId?: string): void
}

/** 调试正文留在当前进程内。按 UTF-16 码元限制总量，不写日志、历史或评测导出。 */
export class DebugModelRequests implements DebugModelRequestsApi {
  private readonly snapshots = new Map<string, RequestSnapshot>()
  private chars = 0

  public constructor(private readonly maxChars = 32 * 1024 * 1024) {}

  public wrap(driver: ModelDriver, sessionId: string, contextId: string): ModelDriver {
    return {
      id: driver.id,
      limits: driver.limits,
      nativeTools: driver.nativeTools,
      dispatchAware: true,
      estimate: (request) => driver.estimate(request),
      stream: (request, signal, beforeDispatch) =>
        modelRequestDispatcher.stream(driver, request, signal, async () => {
          await beforeDispatch?.()
          const id = request.budgetRequestId
          if (!id || signal.aborted || request.mode !== 'work') return
          try {
            const body = JSON.stringify({
              model: driver.id,
              system: request.instructions,
              messages: modelRequestEncoder.messages(request),
              response: modelRequestEncoder.response(request),
              outputTokens: request.outputTokens,
            })
            this.capture(id, { sessionId, contextId, body })
          } catch {
            Log.tag('DebugModelRequests').debug('无法序列化调试请求')
          }
        }),
    }
  }

  private capture(id: string, snapshot: RequestSnapshot): void {
    if (snapshot.body.length > this.maxChars || this.snapshots.has(id)) return
    this.snapshots.set(id, snapshot)
    this.chars += snapshot.body.length
    for (const [key, entry] of this.snapshots) {
      if (this.chars <= this.maxChars) break
      this.snapshots.delete(key)
      this.chars -= entry.body.length
    }
  }

  public read(sessionId: string, contextId: string, requestId: string): string | undefined {
    const entry = this.snapshots.get(requestId)
    if (entry?.sessionId === sessionId && entry.contextId === contextId) return entry.body
    return undefined
  }

  public clear(sessionId?: string): void {
    for (const [key, entry] of this.snapshots) {
      if (sessionId && entry.sessionId !== sessionId) continue
      this.snapshots.delete(key)
      this.chars -= entry.body.length
    }
  }
}
