/** Desktop 定时任务产品契约。 */

/**
 * 定时任务（Scheduled Task）类型。
 *
 * 一条定时任务 = 一个持久化的触发定义：到点时按 `prompt` 在指定工作区起一轮 agent 执行。
 * 调度以 `rrule`（RFC 5545 RRULE）为主，表达力最强、支持自然语言生成；`interval`/`daily`
 * 作为常用预设保留，UI 可映射到 rrule 也可独立计算。
 */
import type { ChatPromptFeatureId, ExecutionModeId } from '@velaros-ai/agent/protocol'
import type { ChatProviderId, ReasoningLevel } from '@velaros-ai/model/contracts'

import type { DesktopCapabilityScope as WorkspaceSpaceKind } from './desktopCapabilityContracts'

/** 定时任务无头执行 session 的统一命名空间；主进程和 renderer 都从这里识别来源。 */
export const ScheduledTaskSessionPrefix = 'scheduled-task:' as const

export function isScheduledTaskSessionId(sessionId: string): boolean {
  return sessionId.startsWith(ScheduledTaskSessionPrefix)
}

/** 定时任务保存的附件元数据；普通文件以路径/元信息进入任务上下文。 */
export interface ScheduledTaskAttachment {
  id: string
  kind: 'image' | 'file'
  name: string
  mediaType: string
  size: number
  path?: string
  lastModified?: number
}

/** 定时任务保存的图片输入；运行时作为 image part 传给模型。 */
export interface ScheduledTaskSerializedImageAttachment {
  id: string
  kind: 'image'
  filename: string
  mediaType: string
  data: string
  size: number
}

/** 固定间隔触发：每 `everyMs` 毫秒一次。 */
export interface ScheduledTaskIntervalSchedule {
  kind: 'interval'
  /** 触发间隔（毫秒），必须为正。 */
  everyMs: number
  /** 可选首次触发时间；未设置时从当前时间加间隔起算。 */
  startAt?: LooseOptional<number>
}

/** 每天定点触发：本地时间每天 `minuteOfDay`（0–1439）分钟处一次。 */
export interface ScheduledTaskDailySchedule {
  kind: 'daily'
  /** 自本地午夜起的分钟数，0–1439。 */
  minuteOfDay: number
}

/**
 * RRULE 触发：RFC 5545 重复规则，时区感知，表达力最强。
 * 自然语言（"每个工作日早 9 点"）由 AI 生成此 rrule。
 */
export interface ScheduledTaskRRuleSchedule {
  kind: 'rrule'
  /** RRULE body：不含 `RRULE:` 前缀，也不含 DTSTART/RDATE/EXDATE（锚点用 startAt）。 */
  rrule: string
  /** IANA 时区，如 'Asia/Shanghai'；按此时区解释墙钟时间。 */
  timezone: string
  /** 起算锚点（毫秒）；RRULE 从此时间起按规则推算。 */
  startAt: number
  /** 可选结束时间（毫秒）；之后不再触发。 */
  endAt?: Nullable<number>
  /** 可选的人类可读描述（如 AI 生成时给出），仅供展示。 */
  description?: string
}

export type ScheduledTaskSchedule =
  ScheduledTaskIntervalSchedule | ScheduledTaskDailySchedule | ScheduledTaskRRuleSchedule

export type ScheduledTaskScheduleKind = ScheduledTaskSchedule['kind']

/** 自然语言 → RRULE 生成结果。 */
export interface GeneratedScheduleRule {
  /** ok：成功生成；unknown：输入不是关于时间/周期的描述。 */
  status: 'ok' | 'unknown'
  /** 生成的 RRULE body（status=ok 时非空）。 */
  rrule: Nullable<string>
  /** 人类可读描述（生成结果解释，或 unknown 的原因）。 */
  description: string
}

export interface GenerateScheduleRuleInput {
  /** 用户的自然语言时间描述。 */
  input: string
  /** 解释时区，默认宿主时区。 */
  timezone?: string
  /** 起算锚点（毫秒），默认 now。 */
  startAt?: number
}

/** running 表示已准入；interrupted 表示执行连接中断、实际结果未确认。 */
export type ScheduledTaskRunStatus = 'running' | 'success' | 'failed' | 'skipped' | 'interrupted'

export interface ScheduledTask {
  id: string
  name: string
  /** 到点时作为用户消息发起 agent 执行的提示词。 */
  prompt: string
  schedule: ScheduledTaskSchedule
  /** 本次任务以哪类工作区身份执行；旧任务缺省按 workspaceRoot 推断。 */
  space?: WorkspaceSpaceKind
  /** 关联的工作区根目录；为空表示无项目上下文。 */
  workspaceRoot: Nullable<string>
  /** 浏览器工作区入口 URL；space=browser 时运行器会用独立后台 session 打开它。 */
  browserUrl?: Nullable<string>
  /** 可选的任务级模型 provider；为空时沿用聊天页默认模型配置。 */
  provider?: Nullable<ChatProviderId>
  /** 可选的任务级模型 id；为空时沿用 provider 默认/聊天页默认模型。 */
  model?: Nullable<string>
  /** 可选的任务级思考深度；为空时沿用系统默认。 */
  reasoningLevel?: Nullable<ReasoningLevel>
  /** 可选的任务级能力。 */
  promptFeatures?: ChatPromptFeatureId[]
  /** 任务执行模式。 */
  executionModes?: ExecutionModeId[]
  /** 用户创建任务时附加的文件/图片元数据。 */
  attachments?: ScheduledTaskAttachment[]
  /** 图片附件的序列化模型输入；普通文件只保留在 attachments 中。 */
  serializedImageAttachments?: ScheduledTaskSerializedImageAttachment[]
  enabled: boolean
  /** 运行时态：当前正在执行时为 true；不持久化。 */
  running?: boolean
  /** 下次预计触发的毫秒时间戳；禁用时为 null。 */
  nextRunAt: Nullable<number>
  /** 上次实际触发的毫秒时间戳。 */
  lastRunAt: Nullable<number>
  lastRunStatus: Nullable<ScheduledTaskRunStatus>
  createdAt: number
  updatedAt: number
}

export interface ScheduledTaskRun {
  id: string
  taskId: string
  startedAt: number
  /** 已确认的结束时间；运行中或结果未确认时保留 null。 */
  finishedAt: Nullable<number>
  status: ScheduledTaskRunStatus
  /** 失败、跳过或结果未确认的说明。 */
  detail: Nullable<string>
}

export interface ScheduledTaskCreateInput {
  /**
   * 幂等键：同一个键重复创建只会得到同一条任务（返回已存在的那条，不再新建）。
   *
   * 聊天里的定时任务提案卡用提案 id 当键——那张卡可能被重载复活、被双击、被两个窗口同时点。
   * 没有幂等键时"怎么建了两个"会被一路怀疑到调度器上，根因却在渲染层。
   */
  idempotencyKey?: Nullable<string>
  name: string
  prompt: string
  schedule: ScheduledTaskSchedule
  space?: WorkspaceSpaceKind
  workspaceRoot?: Nullable<string>
  browserUrl?: Nullable<string>
  provider?: Nullable<ChatProviderId>
  model?: Nullable<string>
  reasoningLevel?: Nullable<ReasoningLevel>
  promptFeatures?: ChatPromptFeatureId[]
  executionModes?: ExecutionModeId[]
  attachments?: ScheduledTaskAttachment[]
  serializedImageAttachments?: ScheduledTaskSerializedImageAttachment[]
  enabled?: boolean
}

export interface ScheduledTaskUpdateInput {
  id: string
  name?: string
  prompt?: string
  schedule?: ScheduledTaskSchedule
  space?: WorkspaceSpaceKind
  workspaceRoot?: Nullable<string>
  browserUrl?: Nullable<string>
  provider?: Nullable<ChatProviderId>
  model?: Nullable<string>
  reasoningLevel?: Nullable<ReasoningLevel>
  promptFeatures?: ChatPromptFeatureId[]
  executionModes?: ExecutionModeId[]
  attachments?: ScheduledTaskAttachment[]
  serializedImageAttachments?: ScheduledTaskSerializedImageAttachment[]
  enabled?: boolean
}

/**
 * 触发器抽象：服务到点时把任务交给它执行，返回结果状态。
 * 具体如何起 agent 执行由宿主在 bootstrap 注入，便于服务层独立单测。
 */
export interface ScheduledTaskRunner {
  run: (
    task: ScheduledTask,
    signal: AbortSignal,
    /** 本次运行的 id；执行器据此把 transcript 持久化到单文件。 */
    runId: string
  ) => Promise<{ status: Extract<ScheduledTaskRunStatus, 'success' | 'failed' | 'skipped'>; detail?: string }>
}

/** 定时任务发生增删改/触发后向 renderer 广播的事件，UI 据此刷新列表。 */
export interface ScheduledTasksChangedEvent {
  kind: 'velaros.scheduledTasksChanged'
  /** 受影响的任务 id（可为空，表示批量变更需整表刷新）。 */
  taskIds: string[]
  changedAt: number
}

// ─── 运行 transcript（Feature ④：单文件回放） ───────────────────────────────────

/**
 * 单次定时任务运行的 transcript 区块。
 *
 * 以最小可回放形态记录无头执行流：助手文本、思考、工具调用+结果。
 * 形状是平的纯数据（无 UI 状态），供渲染层适配成 ChatMessage 区块后用既有聊天组件回放。
 */
export type ScheduledTaskTranscriptBlock =
  | { kind: 'text'; text: string }
  | { kind: 'thinking'; text: string }
  | {
      kind: 'tool'
      toolCallId: string
      toolName: string
      args: Record<string, unknown>
      /** 工具完成后填入；序列化为字符串避免大对象/不可序列化值。 */
      result?: Nullable<string>
      /** 工具出错信息。 */
      error?: Nullable<string>
    }

/** 单次运行的完整 transcript（单文件持久化的内容）。 */
export interface ScheduledTaskRunTranscript {
  /** transcript schema 版本，便于后续演进。 */
  version: 1
  runId: string
  taskId: string
  taskName: string
  prompt: string
  startedAt: number
  finishedAt: Nullable<number>
  status: ScheduledTaskRunStatus
  detail: Nullable<string>
  blocks: ScheduledTaskTranscriptBlock[]
}

// ─── 聊天内提议创建定时任务（Feature ③） ───────────────────────────────────────

/**
 * 模型在对话中提议创建的定时任务草案。
 *
 * 由 `schedule:propose` 工具产出，作为可编辑确认卡渲染到对话；
 * 用户在卡片里复核/修改后确认，才会真正创建任务。模型只负责预填。
 */
export interface ScheduledTaskProposal {
  /** 卡片实例 id，用于去重与状态绑定。 */
  id: string
  name: string
  prompt: string
  /** 自然语言时间描述（如「每个工作日早 9 点」）；卡片据此生成 rrule。 */
  scheduleText?: Nullable<string>
  /** 直接给出的 RRULE body（不含前缀）；与 scheduleText 二选一，rrule 优先。 */
  rrule?: Nullable<string>
  /** 解释 rrule 用的时区；省略时卡片用宿主时区。 */
  timezone?: Nullable<string>
  /** 关联工作区根目录。 */
  workspaceRoot?: Nullable<string>
  /** 任务执行空间；省略时由确认卡按当前选择决定。 */
  space?: Nullable<WorkspaceSpaceKind>
  /** 浏览器工作区入口 URL。 */
  browserUrl?: Nullable<string>
  /** 预选模型 provider。 */
  provider?: Nullable<ChatProviderId>
  /** 预选模型 id。 */
  model?: Nullable<string>
  /** 预选思考深度。 */
  reasoningLevel?: Nullable<ReasoningLevel>
  createdAt: number
}
