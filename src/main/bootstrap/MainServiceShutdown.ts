import { AppError } from '@velaros-ai/core/error'

/** 一次退出按依赖顺序收束所有资源；单个失败保留证据并继续后续清理。 */
export function createMainServiceShutdown(
  steps: readonly { name: string; dispose: () => void | Promise<void> }[]
): () => Promise<void> {
  let completion: Promise<void> | undefined
  return () => {
    // 先登记共享回执，再进入任何服务回调，覆盖并发和重入的退出入口。
    completion ??= Promise.resolve().then(async () => {
      const failures: Error[] = []
      for (const step of steps) {
        try {
          await step.dispose()
        } catch (cause) {
          failures.push(new AppError('INTERNAL', `Failed to dispose resource: ${step.name}`, cause))
        }
      }
      if (failures.length) throw new AggregateError(failures, '部分资源清理失败。')
    })
    return completion
  }
}
