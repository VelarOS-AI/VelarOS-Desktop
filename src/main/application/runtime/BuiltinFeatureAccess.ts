import { AppError } from '@velaros-ai/velaros/core/error'

/** 宿主使用功能中心发布的当前选择与启停通知。 */
export interface FeatureActivation {
  isEnabled(id: string): boolean
  subscribeActivation(listener: (id: string, enabled: boolean) => void | Promise<void>): () => void
}

/** 已交付的端口只在本次启用期间有效。重新启用时，旧请求仍持有已撤销的信号。 */
export class BuiltinFeatureAccess {
  private readonly active = new Map<string, AbortController>()
  private readonly unsubscribe: () => void
  private closed = false

  constructor(private readonly features: FeatureActivation) {
    this.unsubscribe = features.subscribeActivation((id, enabled) => {
      if (!enabled) this.revoke(id)
    })
  }

  public isEnabled(id: string): boolean {
    return !this.closed && this.features.isEnabled(id)
  }

  public signal(id: string): AbortSignal {
    if (!this.isEnabled(id)) return AbortSignal.abort(disabled(id))
    let controller = this.active.get(id)
    if (!controller) {
      controller = new AbortController()
      this.active.set(id, controller)
    }
    return controller.signal
  }

  public close(): void {
    this.closed = true
    this.unsubscribe()
    for (const id of this.active.keys()) this.revoke(id)
  }

  private revoke(id: string): void {
    const controller = this.active.get(id)
    this.active.delete(id)
    controller?.abort(disabled(id))
  }
}

function disabled(id: string): AppError {
  return new AppError('FORBIDDEN', `Desktop feature "${id}" is disabled.`)
}

/** 每次调用同时受调用者取消和本次启用周期约束。 */
export function featureRequestSignal(
  activation: AbortSignal,
  request: Nullable<AbortSignal> = null
): AbortSignal {
  return request && request !== activation ? AbortSignal.any([activation, request]) : activation
}

/** 可选的会话资料在读取途中停用时，调用方沿用基础聊天。其它读取错误照常传播。 */
export async function whileFeatureEnabled<T>(
  activation: LooseOptional<AbortSignal>,
  unavailable: T,
  read: () => Promise<T>
): Promise<T> {
  if (activation?.aborted) return unavailable
  try {
    const result = await read()
    return activation?.aborted ? unavailable : result
  } catch (error) {
    if (activation?.aborted) return unavailable
    throw error
  }
}
