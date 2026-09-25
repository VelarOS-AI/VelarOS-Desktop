import type { TeamModelSelectionTrace } from './team'

export type SubAgentWindDownReason = 'time' | 'turn_cap' | 'user_interrupt'

export type SubAgentTaskResultStatus =
  | 'completed'
  | 'failed'
  | 'aborted'
  | 'wind_down'
  | 'running'

export interface SubAgentToolDigestEntry {
  tool: string
  outcome: 'ok' | 'error'
  hint?: LooseOptional<string>
}

export interface SubAgentTaskArtifacts {
  changed_paths?: string[]
  discovery_paths?: string[]
  verification?: {
    status: 'passed' | 'failed' | 'skipped'
    command?: LooseOptional<string>
  }
}

/**
 * 子 Agent 一次运行的 token/成本用量汇总（跨全部轮次累加）。
 * 由 QueryLoop 从每轮 model span 的四字段冒泡，经派发结果 envelope 回传父 Agent，
 * 供父侧成本感知（不派/派便宜模型的调度依据）。缺字段表示该次运行未回报对应指标。
 */
export interface SubAgentUsage {
  inputTokens?: number
  outputTokens?: number
  totalTokens?: number
  costUsd?: number
  /** 已含在 outputTokens 里的推理 token。 */
  reasoningTokens?: number
  /** 已含在 inputTokens 里、命中 / 写入供应方缓存的部分；界面按缓存单价单独计价。 */
  cacheReadInputTokens?: number
  cacheWriteInputTokens?: number
}

export interface SubAgentTaskResult {
  thread_id: string
  status: SubAgentTaskResultStatus
  summary: string
  /** 调用方声明 output schema 时，经 QueryLoop 校验通过的规范化 JSON 值。 */
  structured_output?: LooseOptional<unknown>
  /** 本次子 Agent 运行的 token/成本用量汇总（跨全部轮次累加）。 */
  usage?: LooseOptional<SubAgentUsage>
  artifacts?: LooseOptional<SubAgentTaskArtifacts>
  tool_digest?: LooseOptional<SubAgentToolDigestEntry[]>
  model_trace?: LooseOptional<TeamModelSelectionTrace>
  wind_down_reason?: LooseOptional<SubAgentWindDownReason>
  full_digest_ref?: LooseOptional<string>
  /** 父 Agent 能否带 thread_id 续跑这条线程（它保留着之前的上下文）；缺省表示本结果不作判断。 */
  resumable?: LooseOptional<boolean>
  /** 可续跑线程的保留期限估计（epoch 毫秒）；线程过多时可能被更早淘汰，过期后续跑会明确报错。 */
  retained_until?: LooseOptional<number>
}

