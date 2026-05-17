interface ActiveSourceSessionExecution {
  /** 当前活跃 execution id。 */
  executionId: string
  /** 同一 session 每次 start 都递增，用于 finally 防串扰。 */
  generation: number
  /** 当前执行的取消控制器。 */
  abortController: AbortController
}

interface StartSourceSessionExecutionResult {
  /** 新执行的取消控制器。 */
  abortController: AbortController
  /** 新执行的 generation。 */
  generation: number
  /** 被取代的旧 execution id。 */
  supersededExecutionId: Nullable<string>
}

/**
 * source session 执行互斥守卫。
 *
 * 同一个聊天 session 同一时间只能有一个活跃执行；新执行开始时会 abort 旧执行。
 * generation 用来防止旧执行 finally 时清掉新执行的 active 状态。
 */
class SourceSessionGuard {
  /** sourceSessionId -> 当前活跃执行。 */
  private readonly activeExecutions = new Map<string, ActiveSourceSessionExecution>()

  /** 开始新执行，并中断同 session 的旧执行。 */
  public start(sourceSessionId: string, executionId: string): StartSourceSessionExecutionResult {
    const current = this.activeExecutions.get(sourceSessionId)
    const generation = (current?.generation ?? 0) + 1

    // 新请求取代旧请求时，旧 abortController 会通知 Agent/工具停止。
    current?.abortController.abort('运行被新的请求取代。')

    const abortController = new AbortController()
    this.activeExecutions.set(sourceSessionId, {
      executionId,
      generation,
      abortController,
    })

    return {
      abortController,
      generation,
      supersededExecutionId: (isPresent(current?.executionId) ? current?.executionId : null),
    }
  }

  /** 用户主动停止当前 session 的活跃执行。 */
  public abort(sourceSessionId: string, reason = '用户停止了运行。'): Nullable<string> {
    const current = this.activeExecutions.get(sourceSessionId)
    if (!current) {
      return null
    }

    current.abortController.abort(reason)
    return current.executionId
  }

  /** 执行结束时清理 active 状态；generation 不匹配说明已经被新执行取代。 */
  public finish(sourceSessionId: string, generation: number): boolean {
    const current = this.activeExecutions.get(sourceSessionId)
    if (!current || current.generation !== generation) {
      return false
    }

    this.activeExecutions.delete(sourceSessionId)
    return true
  }

  /** 获取当前活跃 execution id。 */
  public getActiveExecutionId(sourceSessionId: string): Nullable<string> {
    return (<T,>(value: T) => (isPresent(value) ? value : null))(this.activeExecutions.get(sourceSessionId)?.executionId)
  }
}

export { SourceSessionGuard }
