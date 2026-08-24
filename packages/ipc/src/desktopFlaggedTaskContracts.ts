/** Desktop 建议任务产品契约。 */

import type { DesktopCapabilityScope as WorkspaceSpaceKind } from './desktopCapabilityContracts'
import type { ScheduledTaskTranscriptBlock } from './desktopScheduledTaskContracts'

/** 建议任务无头执行 session 的统一命名空间；主进程和 renderer 共用。 */
export const FlaggedTaskSessionPrefix = 'flagged-task:' as const

export function isFlaggedTaskSessionId(sessionId: string): boolean {
  return sessionId.startsWith(FlaggedTaskSessionPrefix)
}

/**
 * Agent 干活时顺手发现的界外问题，沉淀成的建议任务（项目问题库条目）。
 *
 * 由 `task:flag` 工具产出（主 Agent 与子 Agent 均可），按 workspaceRoot 归入
 * 项目维度问题库（SQLite），在 workbench「问题」面板集中管理；聊天流内只落
 * 一张只读记录卡。用户在面板中可多选/全选并行修复：文件集不相交的并行执行，
 * 相交的自动串行，处理完成的状态与执行过程回放都在面板中查看。
 *
 * `prompt` 必须自包含：文件路径、证据、待办动作全部写清，保证一个没有来源
 * 会话任何上下文的修复 agent 能直接开工。
 */
export interface FlaggedTaskSuggestion {
  id: string
  /** 祈使句短标题，如「修复 pages.css 未定义的 --accent-blue」。 */
  title: string
  /** 给用户看的一两句人话说明：发现了什么、为什么值得单独处理。 */
  tldr: string
  /** 自包含任务描述：文件路径 + 证据 + 要做什么 + 完成判据。 */
  prompt: string
  /** 声明涉及的文件（并行调度依据：文件集不相交的修复才会并行）。 */
  files: string[]
  /** 问题归属的工作区根目录；null 表示无项目上下文（system 空间发现）。 */
  workspaceRoot: string | null
  /** 修复执行空间；据此决定无头执行的工具白名单。 */
  space: WorkspaceSpaceKind | null
  createdAt: number
}

export type FlaggedTaskStatus =
  'pending' | 'dismissed' | 'queued' | 'running' | 'completed' | 'failed'

/** 问题库条目的权威记录（主进程持有，渲染层订阅）。 */
export interface FlaggedTaskRecord {
  suggestion: FlaggedTaskSuggestion
  /** 发现来源会话（溯源用）。 */
  sessionId: string
  status: FlaggedTaskStatus
  /** completed/failed 时的执行结论摘要。 */
  summary: string | null
  /** 同一问题被重复发现的次数（指纹去重命中时 +1，可作优先级信号）。 */
  duplicateCount: number
  updatedAt: number
}

export interface FlaggedTaskChangedEvent {
  sessionId: string
  workspaceRoot: string | null
  record: FlaggedTaskRecord
}

export interface FlaggedTaskDetail {
  record: FlaggedTaskRecord
  /** 修复执行过程回放（与定时任务 transcript 同构，终态时写入）。 */
  transcript: ScheduledTaskTranscriptBlock[]
}
