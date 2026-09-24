import type { ActInvocationSummary } from '@velaros-ai/velaros/contracts'

/** 脚本执行展示沿用可靠 notice 通道：模型一轮里的一个 execute 声明一张卡；observe 不展示。 */
export const ConversationScriptNotice = 'conversation-script'

export type ConversationScriptStatus = 'writing' | 'running' | 'succeeded' | 'failed' | 'cancelled'

/** discarded：所在回合没通过协议校验、一段都没执行，渲染层移除这张卡。 */
export type ConversationScriptNoticeStatus = ConversationScriptStatus | 'discarded'

export interface ConversationScriptProjection {
  /** 卡片身份：`conversation:script:${runId}:${turnId}:${index}`（程序事件没建出卡时末段是执行身份），同一张卡的更新原位替换。 */
  id: string
  runId: string
  turnId: string
  status: ConversationScriptNoticeStatus
  /** 脚本源码（有界）；编写中可能为空。 */
  source: string
  sourceTruncated: boolean
  /** 这次执行落定的能力调用，按发出顺序。 */
  calls: ActInvocationSummary[]
  /** 脚本本身失败（导入、检查或运行错误）的原因。 */
  error: Nullable<string>
}

/** 源码展示上限：足够看清一次脚本，又不让单条 notice 过大。 */
export const ConversationScriptSourceMaxChars = 20_000
