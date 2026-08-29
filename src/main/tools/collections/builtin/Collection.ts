import { systemNotificationTools } from '@mods/system/main/tools/SystemNotification.tool'
import {
  activeDirectiveTools,
  agentWorkflowTools,
  backgroundJobTools,
  categoriesTools,
  confirmationTools,
  contextDistillTools,
  contextRetrievalTools,
  dispatchAgentTools,
  goalTools,
  plansTools,
} from '@velaros-ai/agent'

import { structureToolDescriptionsForCategory } from '../../ToolDescription'

import { peerTools } from './Peers.tool'
import { feedbackTools } from './ProblemFeedback.tool'
import { proposalTools } from './Proposals.tool'
import { userActionCardTools } from './UserActionCard.tool'

/**
 * 跨空间控制面工具，按**使用场景**分成四页。
 *
 * 从前这四页挤在一个 34 工具的 `general` 分类里，于是「按类换入」的粒度等于「全都换进来」：
 * 模型只想读一次目录，却要把子 agent 调度、上下文治理、目标计划、用户交互一起拖进 schema。
 * 拆开之后一页 4–8 个工具；跨场景需求走一次 pageIn 传多页（协议本就收数组）。
 *
 * 分页判据是「拿来干什么」，不是实现文件：`job:*` 是 `agent:dispatch` 的收束路径所以同页，
 * `directive:*` 是上下文约束所以跟 `context:*` 同页。
 */

/**
 * 工具面换入、子 Agent 派发、后台作业收束、同组会话协调——agent 运行自身的控制回路。
 *
 * 同伴面（`peer:*`）与子 agent 派发同页是刻意的：模型在这里做的正是「这活我自己干、派个子
 * agent 去查、还是申请开一条并行会话」这一个决策，三个选项摆在同一页上才比得出来。
 */
const agentControlTools = structureToolDescriptionsForCategory(
  {
    ...categoriesTools,
    ...dispatchAgentTools,
    ...agentWorkflowTools,
    ...backgroundJobTools,
    ...peerTools,
  },
  'agent-control'
)

/** 上下文召回、蒸馏与长期约束——这一轮该记住什么、该忘掉什么。 */
const contextControlTools = structureToolDescriptionsForCategory(
  {
    ...contextRetrievalTools,
    ...contextDistillTools,
    ...activeDirectiveTools,
  },
  'context'
)

/** 目标、计划与方案评审——三种「先对齐再动手」的模式共用一页。 */
const planningTools = structureToolDescriptionsForCategory(
  {
    ...goalTools,
    ...plansTools,
    ...proposalTools,
  },
  'planning'
)

/** 面向用户的交互与产出：确认、提问、动作卡与通知。建议任务由 Flagged Tasks Mod 注入。 */
const interactionTools = structureToolDescriptionsForCategory(
  {
    ...confirmationTools,
    ...feedbackTools,
    ...userActionCardTools,
    ...systemNotificationTools,
  },
  'interaction'
)

export { agentControlTools, contextControlTools, interactionTools, planningTools }
