import type { ActInvocationSummary } from '@velaros-ai/velaros/contracts'

/** 程序与原文展示沿用可靠 notice 通道：每个 execute、observe 或 blobs 声明一张卡。 */
export const ConversationScriptNotice = 'conversation-script'

/** execute 执行一次，observe 登记持续观察，blobs 绑定原文而不执行。 */
export type ConversationScriptKind = 'execute' | 'observe' | 'blobs'

type ConversationScriptStatus =
  'writing' | 'queued' | 'running' | 'succeeded' | 'failed' | 'cancelled'

/** discarded：所在回合没通过协议校验、一段都没执行，渲染层移除这张卡。 */
type ConversationScriptNoticeStatus = ConversationScriptStatus | 'discarded'

export interface ConversationScriptProjection {
  /** 原始执行语言，用于命令回执和恢复展示。 */
  language?: 'node' | 'shell'
  /** 卡片身份：`conversation:script:${runId}:${turnId}:${index}`（程序事件没建出卡时末段是执行身份），同一张卡的更新原位替换。 */
  id: string
  kind: ConversationScriptKind
  runId: string
  turnId: string
  status: ConversationScriptNoticeStatus
  /** 宿主首次观察到本次执行进入 running 的时刻；排队和仅有终态的恢复不补造时间。 */
  startedAt?: number
  /** 脚本源码（有界）；编写中可能为空。 */
  source: string
  sourceTruncated: boolean
  blobName?: string
  /** 已落定的标准进程结果，恢复会话后仍可查看。 */
  processOutput?: string
  processOutputTruncated?: boolean
  /** 这次执行落定的能力调用，按发出顺序；观察卡是最近一次观察运行的调用。 */
  calls: ActInvocationSummary[]
  /** 脚本本身失败（导入、检查或运行错误）的原因；观察卡还包括登记被拒与最近一次运行失败。 */
  error: Nullable<string>
  /** 这次执行用了多少毫秒；观察卡是最近一次运行的。还没有结果时为 null。 */
  durationMs: Nullable<number>
}

/** 源码展示上限：足够看清一次脚本，又不让单条 notice 过大。 */
export const ConversationScriptSourceMaxChars = 20_000

/** 卡片只承载有界摘要；完整调用与进程结果保留在追踪记录中。 */
export const ConversationScriptPreviewLimits = { input: 2_000, output: 6_000 } as const
