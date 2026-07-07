/**
 * 定时任务（Scheduled Task）类型。
 *
 * 一条定时任务 = 一个持久化的触发定义：到点时按 `prompt` 在指定工作区起一轮 agent 执行。
 * 调度以 `rrule`（RFC 5545 RRULE）为主，表达力最强、支持自然语言生成；`interval`/`daily`
 * 作为常用预设保留，UI 可映射到 rrule 也可独立计算。
 */
/** 固定间隔触发：每 `everyMs` 毫秒一次。 */
export interface ScheduledTaskIntervalSchedule {
    kind: 'interval';
    /** 触发间隔（毫秒），必须为正。 */
    everyMs: number;
    /** 可选首次触发时间；未设置时从当前时间加间隔起算。 */
    startAt?: LooseOptional<number>;
}
/** 每天定点触发：本地时间每天 `minuteOfDay`（0–1439）分钟处一次。 */
export interface ScheduledTaskDailySchedule {
    kind: 'daily';
    /** 自本地午夜起的分钟数，0–1439。 */
    minuteOfDay: number;
}
/**
 * RRULE 触发：RFC 5545 重复规则，时区感知，表达力最强。
 * 自然语言（"每个工作日早 9 点"）由 AI 生成此 rrule。
 */
export interface ScheduledTaskRRuleSchedule {
    kind: 'rrule';
    /** RRULE body：不含 `RRULE:` 前缀，也不含 DTSTART/RDATE/EXDATE（锚点用 startAt）。 */
    rrule: string;
    /** IANA 时区，如 'Asia/Shanghai'；按此时区解释墙钟时间。 */
    timezone: string;
    /** 起算锚点（毫秒）；RRULE 从此时间起按规则推算。 */
    startAt: number;
    /** 可选结束时间（毫秒）；之后不再触发。 */
    endAt?: Nullable<number>;
    /** 可选的人类可读描述（如 AI 生成时给出），仅供展示。 */
    description?: string;
}
export type ScheduledTaskSchedule = ScheduledTaskIntervalSchedule | ScheduledTaskDailySchedule | ScheduledTaskRRuleSchedule;
export type ScheduledTaskScheduleKind = ScheduledTaskSchedule['kind'];
/** 自然语言 → RRULE 生成结果。 */
export interface GeneratedScheduleRule {
    /** ok：成功生成；unknown：输入不是关于时间/周期的描述。 */
    status: 'ok' | 'unknown';
    /** 生成的 RRULE body（status=ok 时非空）。 */
    rrule: Nullable<string>;
    /** 人类可读描述（生成结果解释，或 unknown 的原因）。 */
    description: string;
}
export interface GenerateScheduleRuleInput {
    /** 用户的自然语言时间描述。 */
    input: string;
    /** 解释时区，默认宿主时区。 */
    timezone?: string;
    /** 起算锚点（毫秒），默认 now。 */
    startAt?: number;
}
/** 单次触发的结果状态。 */
export type ScheduledTaskRunStatus = 'success' | 'failed' | 'skipped';
export interface ScheduledTask {
    id: string;
    name: string;
    /** 到点时作为用户消息发起 agent 执行的提示词。 */
    prompt: string;
    schedule: ScheduledTaskSchedule;
    /** 关联的工作区根目录；为空表示无项目上下文。 */
    workspaceRoot: Nullable<string>;
    enabled: boolean;
    /** 下次预计触发的毫秒时间戳；禁用时为 null。 */
    nextRunAt: Nullable<number>;
    /** 上次实际触发的毫秒时间戳。 */
    lastRunAt: Nullable<number>;
    lastRunStatus: Nullable<ScheduledTaskRunStatus>;
    createdAt: number;
    updatedAt: number;
}
export interface ScheduledTaskRun {
    id: string;
    taskId: string;
    startedAt: number;
    finishedAt: Nullable<number>;
    status: ScheduledTaskRunStatus;
    /** 失败原因或跳过说明。 */
    detail: Nullable<string>;
}
export interface ScheduledTaskCreateInput {
    name: string;
    prompt: string;
    schedule: ScheduledTaskSchedule;
    workspaceRoot?: Nullable<string>;
    enabled?: boolean;
}
export interface ScheduledTaskUpdateInput {
    id: string;
    name?: string;
    prompt?: string;
    schedule?: ScheduledTaskSchedule;
    workspaceRoot?: Nullable<string>;
    enabled?: boolean;
}
/**
 * 触发器抽象：服务到点时把任务交给它执行，返回结果状态。
 * 具体如何起 agent 执行由宿主在 bootstrap 注入，便于服务层独立单测。
 */
export interface ScheduledTaskRunner {
    run: (task: ScheduledTask, signal: AbortSignal, 
    /** 本次运行的 id；执行器据此把 transcript 持久化到单文件。 */
    runId: string) => Promise<{
        status: ScheduledTaskRunStatus;
        detail?: string;
    }>;
}
/** 定时任务发生增删改/触发后向 renderer 广播的事件，UI 据此刷新列表。 */
export interface ScheduledTasksChangedEvent {
    kind: 'velaros.scheduledTasksChanged';
    /** 受影响的任务 id（可为空，表示批量变更需整表刷新）。 */
    taskIds: string[];
    changedAt: number;
}
/**
 * 单次定时任务运行的 transcript 区块。
 *
 * 以最小可回放形态记录无头执行流：助手文本、思考、工具调用+结果。
 * 形状是平的纯数据（无 UI 状态），供渲染层适配成 ChatMessage 区块后用既有聊天组件回放。
 */
export type ScheduledTaskTranscriptBlock = {
    kind: 'text';
    text: string;
} | {
    kind: 'thinking';
    text: string;
} | {
    kind: 'tool';
    toolCallId: string;
    toolName: string;
    args: Record<string, unknown>;
    /** 工具完成后填入；序列化为字符串避免大对象/不可序列化值。 */
    result?: Nullable<string>;
    /** 工具出错信息。 */
    error?: Nullable<string>;
};
/** 单次运行的完整 transcript（单文件持久化的内容）。 */
export interface ScheduledTaskRunTranscript {
    /** transcript schema 版本，便于后续演进。 */
    version: 1;
    runId: string;
    taskId: string;
    taskName: string;
    prompt: string;
    startedAt: number;
    finishedAt: Nullable<number>;
    status: ScheduledTaskRunStatus;
    detail: Nullable<string>;
    blocks: ScheduledTaskTranscriptBlock[];
}
/**
 * 模型在对话中提议创建的定时任务草案。
 *
 * 由 `propose_scheduled_task` 工具产出，作为可编辑确认卡渲染到对话；
 * 用户在卡片里复核/修改后确认，才会真正创建任务。模型只负责预填。
 */
export interface ScheduledTaskProposal {
    /** 卡片实例 id，用于去重与状态绑定。 */
    id: string;
    name: string;
    prompt: string;
    /** 自然语言时间描述（如「每个工作日早 9 点」）；卡片据此生成 rrule。 */
    scheduleText?: Nullable<string>;
    /** 直接给出的 RRULE body（不含前缀）；与 scheduleText 二选一，rrule 优先。 */
    rrule?: Nullable<string>;
    /** 解释 rrule 用的时区；省略时卡片用宿主时区。 */
    timezone?: Nullable<string>;
    /** 关联工作区根目录。 */
    workspaceRoot?: Nullable<string>;
    createdAt: number;
}
//# sourceMappingURL=scheduledTask.d.ts.map