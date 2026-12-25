import type { ActTurnTrace } from '@velaros-ai/velaros/contracts'

/** 相同的 Platform 回执同时支撑本地详情和数值评测。调用方负责选择可见字段。 */
export function evaluationFacts(trace: ActTurnTrace) {
  const observation = trace.observation.run
  const collection = observation?.collection?.status
  const scripts = trace.executions.map((execution) => ({
    execution,
    language: languageOf(execution.language),
  }))
  const collected =
    observation && collection !== 'paused' && collection !== 'reused' ? observation : null
  const calls = new Map(
    trace.invocations
      .filter((call) => !observation || collected || call.executionId !== observation.executionId)
      .map((call) => [call.id, call])
  )
  return {
    usage: trace.modelAccounting.usage,
    collection,
    observation,
    collected,
    scripts,
    calls: [...calls.values()],
  }
}
function languageOf(language?: string): 'python' | 'node' | 'other' {
  return language === 'python' ? 'python' : !language || language === 'node' ? 'node' : 'other'
}
