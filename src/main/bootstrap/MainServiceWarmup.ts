/** 预热只有一个 owner；停止后不进入下一步，并保留当前步骤的真实收尾回执。 */
export class MainServiceWarmup {
  private stopping = false
  private completion: Promise<void> | null = null
  private stopped: Promise<void> | null = null

  public get isStopping(): boolean {
    return this.stopping
  }

  public run(steps: readonly (() => void | Promise<void>)[]): Promise<void> {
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
  tasks: readonly (() => void | Promise<void>)[]
): Promise<void> {
  const results = await Promise.allSettled(tasks.map((task) => Promise.resolve().then(task)))
  const failures = results.flatMap((result) =>
    result.status === 'rejected' ? [result.reason] : []
  )
  if (failures.length) throw new AggregateError(failures, 'Main service warmup failed.')
}
