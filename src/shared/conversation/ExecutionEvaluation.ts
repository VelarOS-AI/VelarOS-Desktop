import { isFiniteNumber } from '@velaros-ai/velaros/core'

/** 本地评测和上报共用的数字口径。接口不接收聊天、源码、工具参数或模型名称。 */
export class ExecutionEvaluation {
  inputTokens = 0
  outputTokens = 0
  cacheReadTokens = 0
  cacheInputTokens = 0
  cacheWriteTokens = 0
  cacheHits = 0
  cacheMisses = 0
  cacheUnknown = 0
  toolCalls = 0
  toolSuccesses = 0
  toolFailures = 0
  nodeExecutions = 0
  pythonExecutions = 0
  observations = 0
  exec = 0

  model(
    input: Nullable<number>,
    output: Nullable<number>,
    read: Nullable<number>,
    write: Nullable<number>
  ): 'hits' | 'misses' | 'unknown' {
    this.inputTokens += input ?? 0
    this.outputTokens += output ?? 0
    this.cacheWriteTokens += write ?? 0
    if (!isFiniteNumber(input) || !isFiniteNumber(read) || read < 0 || read > input) {
      this.cacheUnknown++
      return 'unknown'
    }
    this.cacheReadTokens += read
    this.cacheInputTokens += input
    if (read > 0) {
      this.cacheHits++
      return 'hits'
    }
    this.cacheMisses++
    return 'misses'
  }
  script(language: 'node' | 'python' | 'shell' | 'other' | 'observe'): void {
    if (language === 'observe') {
      this.observations++
      return
    }
    this.exec++
    if (language === 'python') this.pythonExecutions++
    if (language === 'node') this.nodeExecutions++
  }
  tool(result: 'succeeded' | 'failed' | 'cancelled' | 'pending'): void {
    this.toolCalls++
    if (result === 'succeeded') this.toolSuccesses++
    if (result === 'failed') this.toolFailures++
  }
  get cacheTokenRate(): Nullable<number> {
    return this.cacheInputTokens ? this.cacheReadTokens / this.cacheInputTokens : null
  }
  get cacheRequestRate(): Nullable<number> {
    return this.cacheHits + this.cacheMisses
      ? this.cacheHits / (this.cacheHits + this.cacheMisses)
      : null
  }
}
