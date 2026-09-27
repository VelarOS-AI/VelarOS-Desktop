import { isEmpty } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import { settleTasks } from '../../utils/async'

/** 一次退出按依赖顺序收束所有资源；单个失败保留证据并继续后续清理。 */
export function createMainServiceShutdown(
  steps: ReadonlyArray<{ name: string; dispose: () => void | Promise<void> }>
): () => Promise<void> {
  let completion: Promise<void> | undefined
  return () => {
    // 先登记共享回执，再进入任何服务回调，覆盖并发和重入的退出入口。
    completion ??= Promise.resolve().then(async () => {
      const failures: Error[] = []
      for (const step of steps) {
        try {
          await step.dispose()
          // @arch-guard:suspend code-style/require-error-logging 理由：单步失败不中断后续清理，包成 AppError 收进 failures，全部跑完后以 AggregateError 抛出。
        } catch (cause) {
          failures.push(new AppError('INTERNAL', `Failed to dispose resource: ${step.name}`, cause))
        }
      }
      if (!isEmpty(failures)) throw new AggregateError(failures, '部分资源清理失败。')
    })
    return completion
  }
}

/** 预热只有一个 owner；停止后不进入下一步，并保留当前步骤的真实收尾回执。 */
interface MainServiceWarmupApi {
  readonly isStopping: boolean
  run(steps: ReadonlyArray<() => void | Promise<void>>): Promise<void>
  stop(): Promise<void>
}

export class MainServiceWarmup implements MainServiceWarmupApi {
  private stopping = false
  private completion: Nullable<Promise<void>> = null
  private stopped: Nullable<Promise<void>> = null

  public get isStopping(): boolean {
    return this.stopping
  }

  public run(steps: ReadonlyArray<() => void | Promise<void>>): Promise<void> {
    this.completion ??= Promise.resolve().then(async () => {
      for (const step of steps) {
        if (this.stopping) return
        await step()
      }
    })
    return this.completion
  }

  public stop(): Promise<void> {
    this.stopping = true
    // 初始化失败仍由 run 的调用方处理；关闭端必须继续清理已经创建的服务。
    this.stopped ??= Promise.allSettled(this.completion ? [this.completion] : []).then(
      () => undefined
    )
    return this.stopped
  }
}

/** 并行预热失败后也等待同组任务收尾，避免关闭存储时另一项还在初始化。 */
export async function settleMainServiceWarmups(
  tasks: ReadonlyArray<() => void | Promise<void>>
): Promise<void> {
  await settleTasks(tasks, 'Main service warmup failed.')
}
