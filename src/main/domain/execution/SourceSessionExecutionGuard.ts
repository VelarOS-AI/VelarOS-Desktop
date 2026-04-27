interface ActiveSourceSessionExecution {
  executionId: string
  generation: number
  abortController: AbortController
}

interface StartSourceSessionExecutionResult {
  abortController: AbortController
  generation: number
  supersededExecutionId: string | null
}

class SourceSessionExecutionGuard {
  private readonly activeExecutions = new Map<string, ActiveSourceSessionExecution>()

  start(sourceSessionId: string, executionId: string): StartSourceSessionExecutionResult {
    const current = this.activeExecutions.get(sourceSessionId)
    const generation = (current?.generation ?? 0) + 1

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
      supersededExecutionId: current?.executionId ?? null,
    }
  }

  abort(sourceSessionId: string, reason = '用户停止了运行。'): string | null {
    const current = this.activeExecutions.get(sourceSessionId)
    if (!current) {
      return null
    }

    current.abortController.abort(reason)
    return current.executionId
  }

  finish(sourceSessionId: string, generation: number): boolean {
    const current = this.activeExecutions.get(sourceSessionId)
    if (!current || current.generation !== generation) {
      return false
    }

    this.activeExecutions.delete(sourceSessionId)
    return true
  }

  getActiveExecutionId(sourceSessionId: string): string | null {
    return this.activeExecutions.get(sourceSessionId)?.executionId ?? null
  }
}

export { SourceSessionExecutionGuard }
