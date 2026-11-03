import { isEmpty } from '@velaros-ai/velaros/core'

import type { IpcAdapter } from './IpcEndpoint'

/** 组装层注入具体协议适配器，注册器只持有生命周期。 */
interface IpcRegistryOptions {
  adapters: readonly IpcAdapter[]
}
/** 一组 IPC 的原子注册和逆序释放。 */
export interface IpcRegistryApi {
  register(): () => void
}
class IpcRegistry implements IpcRegistryApi {
  private release?: () => void
  public constructor(private readonly options: IpcRegistryOptions) {}

  public register(): () => void {
    if (this.release) return this.release
    const receipts: Array<() => void> = []
    const release = (): void => {
      if (this.release !== release) return
      this.release = undefined
      const failures: unknown[] = []
      for (const dispose of receipts.splice(0).reverse()) {
        try {
          dispose()
          // @arch-guard:suspend code-style/require-error-logging 理由：单个释放失败不中断其余释放，错误收进 failures，循环后以 AggregateError 抛给调用方。
        } catch (error) {
          failures.push(error)
        }
      }
      if (!isEmpty(failures)) throw new AggregateError(failures, 'IPC registry cleanup failed.')
    }
    this.release = release
    try {
      for (const adapter of this.options.adapters) receipts.push(adapter.register())
    } catch (error) {
      try {
        release()
      } catch (cleanupError) {
        throw new AggregateError([error, cleanupError], 'IPC registry registration failed.')
      }
      throw error
    }
    return release
  }
}

/** 根据组装层给出的适配器创建注册所有者。 */
export function createIpcRegistry(options: IpcRegistryOptions): IpcRegistryApi {
  return new IpcRegistry(options)
}
