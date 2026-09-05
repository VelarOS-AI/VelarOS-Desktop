import { randomUUID } from 'node:crypto'

import type { ReasoningLevel } from '@velaros-ai/agent/protocol'
import { ReasoningLevelValues } from '@velaros-ai/agent/protocol'
import { createManualApprovalOptions } from '@velaros-ai/agent/tool-contract'
import { isEmpty, isPresent } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { ChatProviderId } from '@velaros-ai/model'
import { z } from 'zod'

import type {
  ScheduledTask,
  ScheduledTaskProposal,
  ScheduledTaskRun,
  ScheduledTaskSchedule,
} from '@velaros/ipc'

import { WorkspaceSpaceKindValues } from '@shared/capabilities/DesktopCapabilityScopes'

import { renderParameterDescription as parameterDescription } from '../../../../main/tools/ToolDescription'
import { defineVelaTool } from '../../../../main/tools/ToolTypes'
import { ScheduledTasksSkillId } from '../skills/ScheduledTasks.skill'

/**
 * scheduler 未接线（后台/测试上下文，见 `ToolContextBuilder.attachSchedulingService`）时，
 * 各 action 统一回这个结果而不是抛错——「能力没装上」是运行时形态，不是模型的调用错误。
 */
const schedulingUnavailable = {
  available: false as const,
  message: '当前运行时未接入定时任务服务，无法管理定时任务。',
}

const ChatProviderIdSchema = z
  .string()
  .min(1)
  .transform((value) => value as ChatProviderId)

/** 毫秒时间戳转 ISO；空值透传 null。避免向模型抛裸时间戳。 */
function toIso(ms: Nullable<number>): Nullable<string> {
  return !isPresent(ms) ? null : new Date(ms).toISOString()
}

/** 人类可读的调度摘要，避免直接把 schedule 结构塞给模型。 */
function describeSchedule(schedule: ScheduledTaskSchedule): string {
  switch (schedule.kind) {
    case 'interval':
      return `每 ${Math.round(schedule.everyMs / 1000)} 秒`
    case 'daily': {
      const hh = Math.floor(schedule.minuteOfDay / 60)
        .toString()
        .padStart(2, '0')
      const mm = (schedule.minuteOfDay % 60).toString().padStart(2, '0')
      return `每天 ${hh}:${mm}`
    }
    case 'rrule':
      return schedule.description?.trim() || `RRULE:${schedule.rrule}（${schedule.timezone}）`
    default:
      return '未知调度'
  }
}

/** 供模型消费的任务视图：稳定字段 + 可读时间/调度。 */
function serializeTask(task: ScheduledTask) {
  return {
    id: task.id,
    name: task.name,
    enabled: task.enabled,
    prompt: task.prompt,
    schedule: describeSchedule(task.schedule),
    space: task.space,
    workspaceRoot: task.workspaceRoot,
    browserUrl: task.browserUrl,
    provider: task.provider,
    model: task.model,
    reasoningLevel: task.reasoningLevel,
    nextRunAt: toIso(task.nextRunAt),
    lastRunAt: toIso(task.lastRunAt),
    lastRunStatus: task.lastRunStatus,
  }
}

/**
 * 「这条任务做什么 / 在哪做」的字段集合。
 *
 * 定时任务到点是以 `never-ask` + `unattended` 跑的，工具白名单里有 system:run / project:edit。
 * 用户在 propose 卡片上签字确认的是**这几个字段的具体取值**；改掉它们等于换了一条任务，
 * 而签名还挂在原处（签的是 A、跑起来的是 B）。所以改这些必须重新过用户的手。
 *
 * 不在此表里的 `name`（纯标签）与 `enabled`/`rrule`/`timezone`/`reasoningLevel`（节奏与开关）
 * 保持无确认：它们改变的是「什么时候跑 / 跑不跑」，不改变「跑起来会干什么」。
 */
const ScheduledTaskIdentityFieldLabels = {
  prompt: '提示词',
  space: '运行空间',
  workspaceRoot: '工作区根目录',
  browserUrl: '浏览器入口 URL',
  provider: '模型 provider',
  model: '模型',
} as const

type ScheduledTaskIdentityField = keyof typeof ScheduledTaskIdentityFieldLabels

/** 确认卡里展示的字段取值：空值统一显示为「（未设置）」，长文本截断。 */
function describeFieldValue(value: Nullable<string>): string {
  if (!isPresent(value) || !value.trim()) return '（未设置）'
  const text = value.trim()
  return text.length > 200 ? `${text.slice(0, 200)}…` : text
}

/** 逐字段比对身份字段，回出真正发生变化的那些（值相同的传入不算改动，不弹卡）。 */
function collectScheduledTaskIdentityChanges(
  existing: ScheduledTask,
  next: Partial<Record<ScheduledTaskIdentityField, Nullable<string>>>
): Array<{ field: ScheduledTaskIdentityField; before: Nullable<string>; after: string }> {
  const changes: Array<{
    field: ScheduledTaskIdentityField
    before: Nullable<string>
    after: string
  }> = []
  for (const field of Object.keys(
    ScheduledTaskIdentityFieldLabels
  ) as ScheduledTaskIdentityField[]) {
    const after = next[field]
    if (!isPresent(after) || !after.trim()) continue
    const before = existing[field] ?? null
    if (before === after) continue
    changes.push({ field, before, after })
  }
  return changes
}

/** 供模型消费的运行历史视图。 */
function serializeRun(run: ScheduledTaskRun) {
  return {
    id: run.id,
    status: run.status,
    startedAt: toIso(run.startedAt),
    finishedAt: toIso(run.finishedAt),
    detail: run.detail,
  }
}

/**
 * 在对话中提议创建一条定时任务。
 *
 * 工具不直接落库：它产出一个 {@link ScheduledTaskProposal}，由前端渲染成**我方稳定表单卡片**
 * （非任意 HTML）。用户在卡片里复核/修改名称、提示词、调度，确认后才通过 scheduler IPC 真正创建。
 * 模型只负责预填，最终决定权与控件形态都在我方。
 *
 * 结果字段 `scheduledTaskProposal` 会被 runtime 的 notice 提取层转成独立 notice 事件，
 * 落成 `scheduled-task-proposal` 内容块（与 user-action-card / workspace-switch 同机制）。
 */
const proposeScheduledTask = defineVelaTool<{
  name: string
  prompt: string
  scheduleText?: string
  rrule?: string
  timezone?: string
  space?: ScheduledTask['space']
  workspaceRoot?: string
  browserUrl?: string
  provider?: ChatProviderId
  model?: string
  reasoningLevel?: ReasoningLevel
}>({
  name: 'schedule:propose',
  role: 'control',
  category: 'scheduling',
  usageSkillId: ScheduledTasksSkillId,
  summary: '在对话中提议创建一条定时任务（弹出可编辑确认卡，用户确认后才创建）。',
  suitable: [
    '用户希望「每天/每周/每隔一段时间」自动跑一段提示词，或表达了周期性自动化意图。',
    '需要把一次性请求沉淀为可复用的定时巡检/汇报/提醒。',
  ],
  forbidden: [
    '不要用它直接创建任务——它只弹确认卡，真正创建由用户在卡片里确认。',
    '不要为只跑一次的临时请求提议定时任务。',
  ],
  protocol: [
    '优先用 scheduleText 传自然语言时间（如「每个工作日早 9 点」），卡片会自动生成 RRULE 并展示人类可读描述。',
    '若你已确切知道 RRULE，可直接传 rrule（不含 RRULE: 前缀）。rrule 与 scheduleText 同时给出时以 rrule 优先。',
    '直接传 rrule 且任务包含具体墙钟时间时，必须在规则中显式写 BYHOUR 和 BYMINUTE；本工具没有单独的时间或 DTSTART 参数，不会替缺失字段补时分。',
    '用户明确给出引号内或其他字面触发提示词时，prompt 必须逐字使用，不要增加“提醒用户”等前缀或改写内容。',
    'prompt 写清任务触发时希望 agent 完成什么；name 给一个简短可识别的名称。',
  ],
  usage: [
    '传 name、prompt，以及 scheduleText 或 rrule 之一；可选 timezone、space、workspaceRoot、browserUrl、provider、model、reasoningLevel。',
  ],
  examples: [
    {
      name: '每日仓库巡检',
      prompt: '检查仓库 CI 状态并汇总失败原因',
      scheduleText: '每个工作日早上 9 点',
    },
    {
      name: '每小时备份提醒',
      prompt: '提醒我提交并推送当前进度',
      rrule: 'FREQ=HOURLY;INTERVAL=1',
    },
    {
      name: '工作日晨报',
      prompt: '汇总今日计划',
      rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0',
      timezone: 'Asia/Shanghai',
    },
  ],
  notes: ['用户可在卡片里修改任何字段；只有点击确认才会创建任务。'],
  schema: z.object({
    name: z
      .string()
      .min(1)
      .max(120)
      .describe(parameterDescription({ description: '定时任务的简短可识别名称。' })),
    prompt: z
      .string()
      .min(1)
      .describe(
        parameterDescription({
          description: '任务触发时作为用户消息发起 agent 执行的提示词。',
        })
      ),
    scheduleText: z
      .string()
      .min(1)
      .max(300)
      .optional()
      .describe(
        parameterDescription({
          description: '自然语言时间/周期描述。',
          notes: ['例如「每个工作日早 9 点」「每隔 2 小时」。卡片会据此生成 RRULE。'],
        })
      ),
    rrule: z
      .string()
      .min(1)
      .max(500)
      .optional()
      .describe(
        parameterDescription({
          description: 'RFC 5545 RRULE body（不含 RRULE: 前缀）。',
          usage: [
            '确切知道规则时直接给出；与 scheduleText 同时给出时优先用 rrule。',
            '有具体执行时间时同时写入 BYHOUR 和 BYMINUTE，例如工作日 09:00 使用 FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0。',
          ],
        })
      ),
    timezone: z
      .string()
      .min(1)
      .max(80)
      .optional()
      .describe(
        parameterDescription({
          description: '解释 RRULE 的 IANA 时区，如 Asia/Shanghai。',
          notes: ['省略时卡片使用宿主时区。'],
        })
      ),
    workspaceRoot: z
      .string()
      .min(1)
      .optional()
      .describe(
        parameterDescription({
          description: '关联的工作区根目录绝对路径（可选）。',
        })
      ),
    space: z
      .enum(WorkspaceSpaceKindValues)
      .optional()
      .describe(
        parameterDescription({
          description: '任务运行空间：project/system/browser。',
          notes: ['browser 任务应同时提供 browserUrl。'],
        })
      ),
    browserUrl: z
      .string()
      .min(1)
      .optional()
      .describe(
        parameterDescription({
          description: '浏览器工作区入口 URL。每次运行会用后台无头浏览器打开该 URL。',
        })
      ),
    provider: ChatProviderIdSchema.optional().describe(
      parameterDescription({ description: '预选模型 provider。' })
    ),
    model: z
      .string()
      .min(1)
      .optional()
      .describe(parameterDescription({ description: '预选模型 id。' })),
    reasoningLevel: z
      .enum(ReasoningLevelValues)
      .optional()
      .describe(parameterDescription({ description: '预选思考深度。' })),
  }),
  permissions: [],
  // 非阻塞：弹卡后模型可继续推进，真正创建由用户在卡片里完成。
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const proposal: ScheduledTaskProposal = {
      id: randomUUID(),
      name: input.name.trim(),
      prompt: input.prompt.trim(),
      scheduleText: input.scheduleText?.trim() || null,
      rrule: input.rrule?.trim() || null,
      timezone: input.timezone?.trim() || null,
      space: input.space ?? null,
      workspaceRoot: input.workspaceRoot?.trim() || null,
      browserUrl: input.browserUrl?.trim() || null,
      provider: input.provider ?? null,
      model: input.model?.trim() || null,
      reasoningLevel: input.reasoningLevel ?? null,
      createdAt: Date.now(),
    }
    return {
      proposed: true,
      // notice 提取层据此字段名生成 scheduled-task-proposal 通知；用户确认后由卡片创建任务。
      scheduledTaskProposal: proposal,
      message:
        '已在对话中展示定时任务确认卡。用户可复核/修改名称、提示词与调度，确认后才会创建任务。',
    }
  },
})

/** 列出已存在的定时任务及其下次/上次触发状态。 */
const listScheduledTasks = defineVelaTool<Record<string, never>>({
  name: 'schedule:list',
  role: 'inspect',
  category: 'scheduling',
  summary: '列出所有已创建的定时任务（含启用态、下次/上次触发时间与调度摘要）。',
  suitable: [
    '用户问「我有哪些定时任务/自动化在跑」或想复核已有安排。',
    '在更新/删除/立即运行之前，先拿到目标任务的 id。',
  ],
  forbidden: ['不要用它创建任务；创建走 schedule:propose 确认卡。'],
  usage: ['无参数，直接调用。'],
  examples: [{}],
  notes: ['返回的 id 是后续 update/delete/run 类工具的入参。'],
  schema: z.object({}),
  permissions: [],
  capabilities: {
    effectKind: 'read',
    readScopes: ['scheduled-tasks'],
    concurrency: 'safe',
    reason: 'list scheduled task definitions and status',
  },
  isConcurrencySafe: () => true,
  execute: async (_input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const scheduling = ctx.scheduling
    if (!scheduling) return schedulingUnavailable

    const tasks = scheduling.listTasks().map(serializeTask)
    return {
      available: true,
      count: tasks.length,
      tasks,
      message: isEmpty(tasks) ? '当前没有任何定时任务。' : `共 ${tasks.length} 条定时任务。`,
    }
  },
})

/** 查看某条定时任务近期的运行历史。 */
const getScheduledTaskRuns = defineVelaTool<{ taskId: string; limit?: number }>({
  name: 'schedule:list_runs',
  role: 'inspect',
  category: 'scheduling',
  summary: '查看某条定时任务近期的运行历史（成功/失败/跳过与说明）。',
  suitable: ['用户想知道某个定时任务最近有没有跑、是否失败及原因。'],
  forbidden: ['不确定 taskId 时先 schedule:list 拿准。'],
  usage: ['传 taskId；可选 limit（默认取近若干条，最多不超过服务上限）。'],
  examples: [{ taskId: 'task-id-from-list' }],
  notes: ['运行记录按新→旧返回。'],
  schema: z.object({
    taskId: z
      .string()
      .min(1)
      .describe(parameterDescription({ description: '定时任务 id（来自 schedule:list）。' })),
    limit: z
      .number()
      .int()
      .min(1)
      .max(100)
      .optional()
      .describe(parameterDescription({ description: '返回的最近运行条数上限。' })),
  }),
  permissions: [],
  capabilities: {
    effectKind: 'read',
    readScopes: ['scheduled-task-runs'],
    concurrency: 'safe',
    reason: 'read scheduled task run history',
  },
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const scheduling = ctx.scheduling
    if (!scheduling) return schedulingUnavailable

    const runs = scheduling.listRuns(input.taskId.trim(), input.limit).map(serializeRun)
    return {
      available: true,
      taskId: input.taskId.trim(),
      count: runs.length,
      runs,
      message: isEmpty(runs) ? '该任务还没有运行记录。' : `返回近 ${runs.length} 条运行记录。`,
    }
  },
})

/** 更新已存在定时任务的名称、提示词、启用态或调度（RRULE）。 */
const updateScheduledTask = defineVelaTool<{
  taskId: string
  name?: string
  prompt?: string
  enabled?: boolean
  rrule?: string
  timezone?: string
  space?: ScheduledTask['space']
  workspaceRoot?: string
  browserUrl?: string
  provider?: ChatProviderId
  model?: string
  reasoningLevel?: ReasoningLevel
}>({
  name: 'schedule:update',
  role: 'control',
  category: 'scheduling',
  summary: '更新定时任务：改名称/提示词、启用或停用、或改调度（RRULE）。只改传入的字段。',
  suitable: [
    '用户要求「暂停/停用」「重新启用」某个定时任务（传 enabled）。',
    '用户要求改任务名称、改触发时它要做的事（prompt），或改触发规律（rrule）。',
  ],
  forbidden: [
    '不要用它创建任务；创建走 schedule:propose 确认卡。',
    '不确定 taskId 时先用 schedule:list 拿准，别猜。',
  ],
  protocol: [
    '只传需要改动的字段；未传字段保持不变。',
    '改调度用 rrule（RFC 5545 body，不含 RRULE: 前缀）；不确定时区就省略 timezone，沿用原任务时区或宿主时区。',
    '停用任务传 enabled=false，重新启用传 enabled=true。',
  ],
  usage: [
    '传 taskId 与任意需要改动的字段（name/prompt/enabled/rrule/timezone/space/workspaceRoot/browserUrl/provider/model/reasoningLevel）。',
  ],
  examples: [
    { taskId: 'task-id-from-list', enabled: false },
    { taskId: 'task-id-from-list', prompt: '改成汇总本周所有失败的 CI' },
  ],
  notes: [
    '未传的字段保持不变；改调度只有传 rrule 时才生效。',
    '改 prompt/space/workspaceRoot/browserUrl/provider/model 会弹确认卡（展示改动前后），用户同意后才生效；改 name/enabled/rrule/timezone/reasoningLevel 不弹卡。',
  ],
  schema: z.object({
    taskId: z
      .string()
      .min(1)
      .describe(parameterDescription({ description: '要更新的定时任务 id。' })),
    name: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe(parameterDescription({ description: '新的任务名称。' })),
    prompt: z
      .string()
      .min(1)
      .optional()
      .describe(parameterDescription({ description: '新的触发提示词。' })),
    enabled: z
      .boolean()
      .optional()
      .describe(parameterDescription({ description: '启用(true)或停用(false)该任务。' })),
    rrule: z
      .string()
      .min(1)
      .max(500)
      .optional()
      .describe(
        parameterDescription({
          description: '新的 RRULE body（不含 RRULE: 前缀）。',
          usage: ['需要改触发规律时才传。'],
        })
      ),
    timezone: z
      .string()
      .min(1)
      .max(80)
      .optional()
      .describe(
        parameterDescription({
          description: '解释新 RRULE 的 IANA 时区，如 Asia/Shanghai。',
          notes: ['仅在同时改 rrule 时有意义；省略则沿用原时区或宿主时区。'],
        })
      ),
    space: z
      .enum(WorkspaceSpaceKindValues)
      .optional()
      .describe(parameterDescription({ description: '新的任务运行空间。' })),
    workspaceRoot: z
      .string()
      .min(1)
      .optional()
      .describe(parameterDescription({ description: '新的项目工作区根目录。' })),
    browserUrl: z
      .string()
      .min(1)
      .optional()
      .describe(parameterDescription({ description: '新的浏览器工作区入口 URL。' })),
    provider: ChatProviderIdSchema.optional().describe(
      parameterDescription({ description: '新的模型 provider。' })
    ),
    model: z
      .string()
      .min(1)
      .optional()
      .describe(parameterDescription({ description: '新的模型 id。' })),
    reasoningLevel: z
      .enum(ReasoningLevelValues)
      .optional()
      .describe(parameterDescription({ description: '新的思考深度。' })),
  }),
  permissions: [],
  capabilities: {
    effectKind: 'write',
    writeScopes: ['scheduled-tasks'],
    concurrency: 'unsafe',
    reason: 'update scheduled task definition or enabled state',
  },
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const scheduling = ctx.scheduling
    if (!scheduling) return schedulingUnavailable

    const taskId = input.taskId.trim()
    let existing: ScheduledTask
    try {
      existing = scheduling.getTask(taskId)
    } catch {
      // arch-guard:silent-catch-ok 任务缺席经 message 显式回告模型，非静默
      return {
        available: true,
        updated: false,
        message: `找不到 id 为 ${taskId} 的定时任务。请先用 schedule:list 核对。`,
      }
    }

    // 身份字段（做什么/在哪做）改动必须重新过确认卡：propose 的门只守住"建"，改 prompt 与
    // workspaceRoot 若零确认，`propose 无害任务 → 用户确认 → update 换掉正文 → run_now`
    // 就是一条完整的绕门路径，终点是一个 never-ask 无人值守、能写文件能跑命令的执行体。
    const identityChanges = collectScheduledTaskIdentityChanges(existing, {
      prompt: input.prompt,
      space: input.space,
      workspaceRoot: input.workspaceRoot,
      browserUrl: input.browserUrl,
      provider: input.provider,
      model: input.model,
    })
    if (!isEmpty(identityChanges)) {
      const decision = await ctx.approval.awaitConfirmationDecision(
        [
          `确认修改定时任务「${existing.name}」的执行内容？该任务到点会以无人值守方式自动运行。`,
          ...identityChanges.map(
            (change) =>
              `· ${ScheduledTaskIdentityFieldLabels[change.field]}：` +
              `${describeFieldValue(change.before)} → ${describeFieldValue(change.after)}`
          ),
        ].join('\n'),
        ctx.abortSignal,
        createManualApprovalOptions({
          approvalRisk: 'high',
          riskScope: `scheduled-task-update:${taskId}`,
        })
      )
      if (!decision.approved)
        return {
          available: true,
          updated: false,
          message: decision.message?.trim()
            ? `用户拒绝修改该定时任务，并说明：${decision.message.trim()}`
            : '用户拒绝修改该定时任务的执行内容。',
        }
    }

    // 仅当传了 rrule 才改调度；沿用原 rrule 锚点/时区，否则用宿主时区、now 作锚点。
    let schedule: ScheduledTaskSchedule | undefined
    if (input.rrule?.trim()) {
      const prior = existing.schedule.kind === 'rrule' ? existing.schedule : null
      schedule = {
        kind: 'rrule',
        rrule: input.rrule.trim(),
        timezone:
          input.timezone?.trim() ||
          prior?.timezone ||
          Intl.DateTimeFormat().resolvedOptions().timeZone,
        startAt: prior?.startAt ?? Date.now(),
      }
    }

    const updated = scheduling.updateTask({
      id: taskId,
      name: input.name?.trim(),
      prompt: input.prompt?.trim(),
      enabled: input.enabled,
      schedule,
      space: input.space,
      workspaceRoot: input.workspaceRoot?.trim(),
      browserUrl: input.browserUrl?.trim(),
      provider: input.provider,
      model: input.model?.trim(),
      reasoningLevel: input.reasoningLevel,
    })
    return {
      available: true,
      updated: true,
      task: serializeTask(updated),
      message: `已更新定时任务「${updated.name}」。`,
    }
  },
})

/** 删除一条定时任务（需用户确认）。 */
const deleteScheduledTask = defineVelaTool<{ taskId: string }>({
  name: 'schedule:delete',
  role: 'control',
  category: 'scheduling',
  summary: '删除一条定时任务及其运行历史（弹确认，用户同意后才删）。',
  suitable: ['用户明确要求删除/取消某个不再需要的定时任务。'],
  forbidden: ['不确定 taskId 时先 schedule:list；删除不可撤销，别误删。'],
  usage: ['传 taskId。'],
  examples: [{ taskId: 'task-id-from-list' }],
  notes: ['删除会弹确认卡，用户同意后才真正删除，并清除该任务运行历史。'],
  schema: z.object({
    taskId: z
      .string()
      .min(1)
      .describe(parameterDescription({ description: '要删除的定时任务 id。' })),
  }),
  permissions: [],
  capabilities: {
    effectKind: 'destructive',
    writeScopes: ['scheduled-tasks', 'scheduled-task-runs'],
    concurrency: 'unsafe',
    reason: 'permanently delete scheduled task and run history',
  },
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const scheduling = ctx.scheduling
    if (!scheduling) return schedulingUnavailable

    const taskId = input.taskId.trim()
    let existing: ScheduledTask
    try {
      existing = scheduling.getTask(taskId)
    } catch {
      // arch-guard:silent-catch-ok 任务缺席经 message 显式回告模型，非静默
      return {
        available: true,
        deleted: false,
        message: `找不到 id 为 ${taskId} 的定时任务。`,
      }
    }

    const decision = await ctx.approval.awaitConfirmationDecision(
      `确认删除定时任务「${existing.name}」？删除后其运行历史一并清除，不可撤销。`,
      ctx.abortSignal,
      createManualApprovalOptions({
        approvalRisk: 'high',
        riskScope: `scheduled-task-delete:${taskId}`,
      })
    )
    if (!decision.approved)
      return {
        available: true,
        deleted: false,
        message: decision.message?.trim()
          ? `用户拒绝删除，并说明：${decision.message.trim()}`
          : '用户拒绝删除该定时任务。',
      }

    await scheduling.deleteTask(taskId)
    return {
      available: true,
      deleted: true,
      taskId,
      message: `已删除定时任务「${existing.name}」。`,
    }
  },
})

/** 立即手动触发一次定时任务。 */
const runScheduledTaskNow = defineVelaTool<{ taskId: string }>({
  name: 'schedule:run_now',
  role: 'execute',
  category: 'scheduling',
  summary: '立即手动触发一次定时任务（不改变既有调度节奏）。',
  suitable: ['用户想现在就跑一次某个定时任务，验证效果或提前执行。'],
  forbidden: ['不确定 taskId 时先 schedule:list。'],
  usage: ['传 taskId。'],
  examples: [{ taskId: 'task-id-from-list' }],
  notes: [
    '立即运行不改变既有调度节奏，仍按原计划推进下次触发。',
    '会弹确认卡并展示待执行的提示词，用户同意后才真正触发（它等价于现在就以无人值守方式跑一遍）。',
  ],
  schema: z.object({
    taskId: z
      .string()
      .min(1)
      .describe(parameterDescription({ description: '要立即运行的定时任务 id。' })),
  }),
  permissions: [],
  capabilities: {
    effectKind: 'execute',
    readScopes: ['scheduled-tasks'],
    writeScopes: ['scheduled-task-runs'],
    concurrency: 'unsafe',
    reason: 'trigger scheduled task execution immediately',
  },
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const scheduling = ctx.scheduling
    if (!scheduling) return schedulingUnavailable

    const taskId = input.taskId.trim()
    let existing: ScheduledTask
    try {
      existing = scheduling.getTask(taskId)
    } catch {
      // arch-guard:silent-catch-ok 任务缺席经 message 显式回告模型，非静默
      return {
        available: true,
        triggered: false,
        message: `找不到 id 为 ${taskId} 的定时任务。请先用 schedule:list 核对。`,
      }
    }

    // 立即运行 = 现在就以 never-ask + 无人值守跑一遍这段提示词（工具白名单含 system:run）。
    // 它是"执行"而不是"查看"，破坏力大于被守住的 delete，因此同样走每次亲自裁决的硬门。
    const decision = await ctx.approval.awaitConfirmationDecision(
      `确认立即运行定时任务「${existing.name}」？它会以无人值守方式执行以下提示词：\n${describeFieldValue(existing.prompt)}`,
      ctx.abortSignal,
      createManualApprovalOptions({
        approvalRisk: 'high',
        riskScope: `scheduled-task-run:${taskId}`,
      })
    )
    if (!decision.approved)
      return {
        available: true,
        triggered: false,
        message: decision.message?.trim()
          ? `用户拒绝立即运行，并说明：${decision.message.trim()}`
          : '用户拒绝立即运行该定时任务。',
      }

    try {
      const run = await scheduling.runNow(taskId)
      return {
        available: true,
        triggered: true,
        run: serializeRun(run),
        message: `已触发一次运行，状态：${run.status}。`,
      }
    } catch (error) {
      return {
        available: true,
        triggered: false,
        message: `触发失败：${AppError.getMessage(error)}`,
      }
    }
  },
})

/** 创建入口：只有确认卡提案，与管理入口同归按需加载的 scheduling 分类。 */
const scheduledTaskProposalTools = {
  'schedule:propose': proposeScheduledTask,
}

/** 管理入口：列出/查看/更新/删除/立即运行；归入按需加载的 scheduling 分类。 */
const scheduledTaskManagementTools = {
  'schedule:list': listScheduledTasks,
  'schedule:list_runs': getScheduledTaskRuns,
  'schedule:update': updateScheduledTask,
  'schedule:delete': deleteScheduledTask,
  'schedule:run_now': runScheduledTaskNow,
}

export { scheduledTaskManagementTools, scheduledTaskProposalTools }
