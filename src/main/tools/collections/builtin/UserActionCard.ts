import type {
  ChatPromptFeatureId,
  UserActionCard,
  UserActionCardResult,
  UserActionForm,
  UserActionFormValue,
} from '@velaros-ai/agent/protocol'
import {
  isArray,
  isBlank,
  isBoolean,
  isEmpty,
  isNumber,
  isPlainObject,
  isString,
  isTrue,
  Log,
  optionalWhen,
  toNullable,
  toOptional,
} from '@velaros-ai/core'
import { z } from 'zod'

import {
  DesktopPluginPromptFeatures,
  getDesktopToolCategoriesForPromptFeatures,
} from '@shared/capabilities/DesktopPromptFeatures'

import { renderParameterDescription as parameterDescription } from '../../ToolDescription'
import type { ToolContext } from '../../ToolTypes'

import { getUserActionFormPreset, UserActionFormPresetIds } from './UserActionFormPresets'

const promptFeatureSchema = z.enum(
  DesktopPluginPromptFeatures as [ChatPromptFeatureId, ...ChatPromptFeatureId[]]
)
const cardToneSchema = z.enum(['info', 'warning', 'success', 'danger']).default('info')
const cardIconSchema = z
  .enum([
    'info',
    'warning',
    'success',
    'danger',
    'plugin',
    'plan',
    'target',
    'tool',
    'workspace',
    'memory',
  ])
  .default('info')
const actionIconSchema = z
  .enum([
    'confirm',
    'plugin',
    'plan',
    'target',
    'open',
    'send',
    'reject',
    'input',
    'tool',
    'workspace',
    'memory',
  ])
  .optional()
const actionInputSchema = z
  .object({
    placeholder: z.string().trim().min(1).max(120).optional(),
    required: z.boolean().default(false),
    maxLength: z.number().int().min(1).max(2000).default(500),
  })
  .optional()
const formPresetSchema = z.enum(UserActionFormPresetIds)
const userActionFormOptionSchema = z.object({
  value: z.string().trim().min(1).max(120),
  label: z.string().trim().min(1).max(120),
  description: z.string().trim().min(1).max(240).optional(),
  /** 模型推荐项：渲染时显示"推荐"标记，帮用户在拿不准时有个默认倾向。 */
  recommended: z.boolean().optional(),
})
const userActionFormFieldSchema = z
  .object({
    id: z
      .string()
      .trim()
      .regex(/^[A-Za-z][\w-]{0,63}$/u, 'id 必须以字母开头，只能包含字母、数字、下划线或短横线。'),
    type: z.enum(['text', 'textarea', 'number', 'select', 'radio', 'checkbox', 'checkboxes']),
    label: z.string().trim().min(1).max(120),
    required: z.boolean().optional(),
    placeholder: z.string().trim().min(1).max(160).optional(),
    help: z.string().trim().min(1).max(240).optional(),
    options: z.array(userActionFormOptionSchema).min(1).max(12).optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    step: z.number().positive().optional(),
    maxLength: z.number().int().min(1).max(2000).optional(),
    defaultValue: z.union([z.string(), z.number(), z.boolean(), z.array(z.string())]).optional(),
  })
  .superRefine((value, ctx) => {
    const needsOptions =
      value.type === 'select' || value.type === 'radio' || value.type === 'checkboxes'
    if (needsOptions && !value.options?.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['options'],
        message: `${value.type} 字段必须提供 options。`,
      })
    }
    if (!needsOptions && value.options?.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['options'],
        message: `${value.type} 字段不能提供 options。`,
      })
    }
    if (
      value.type !== 'number' &&
      (isNumber(value.min) || isNumber(value.max) || isNumber(value.step))
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['type'],
        message: 'min/max/step 只适用于 number 字段。',
      })
    }
    if (value.type !== 'text' && value.type !== 'textarea' && isNumber(value.maxLength)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['maxLength'],
        message: 'maxLength 只适用于 text 或 textarea 字段。',
      })
    }
    if (isNumber(value.min) && isNumber(value.max) && value.min > value.max) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['min'],
        message: 'min 不能大于 max。',
      })
    }
  })
const userActionFormSchema = z.object({
  layout: z.enum(['stack', 'grid']).default('stack'),
  submitLabel: z.string().trim().min(1).max(40).optional(),
  cancelLabel: z.string().trim().min(1).max(40).optional(),
  fields: z.array(userActionFormFieldSchema).min(1).max(12),
  presentation: z.enum(['wizard']).optional(),
})
const presetCardKindSchema = z.enum(['info', 'plugin', 'form', 'confirm']).default('info')
const cardActionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('enable_prompt_features'),
    label: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .describe(parameterDescription({ description: '按钮可访问标签。' })),
    completedLabel: z.string().trim().min(1).max(40).optional(),
    icon: actionIconSchema.describe(
      parameterDescription({
        description: '按钮图标；省略时按动作语义自动选。取值见 interaction:read_me。',
      })
    ),
    promptFeatures: z
      .array(promptFeatureSchema)
      .min(1)
      .max(10)
      .describe(parameterDescription({ description: '点击后开启的插件或 prompt feature。' })),
    completedDescription: z.string().trim().min(1).max(240).optional(),
    disableAfterClick: z
      .boolean()
      .default(false)
      .describe(parameterDescription({ description: '点击成功后是否禁用按钮。' })),
  }),
  z.object({
    kind: z.literal('acknowledge'),
    label: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .describe(parameterDescription({ description: '按钮可访问标签。' })),
    completedLabel: z.string().trim().min(1).max(40).optional(),
    icon: actionIconSchema.describe(
      parameterDescription({ description: '按钮图标。', notes: ['省略时按动作语义选择。'] })
    ),
    completedDescription: z.string().trim().min(1).max(240).optional(),
    disableAfterClick: z
      .boolean()
      .default(false)
      .describe(parameterDescription({ description: '点击成功后是否禁用按钮。' })),
  }),
  z.object({
    kind: z.literal('reject'),
    label: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .describe(parameterDescription({ description: '拒绝按钮可访问标签。' })),
    completedLabel: z.string().trim().min(1).max(40).optional(),
    icon: actionIconSchema.describe(
      parameterDescription({ description: '按钮图标。', notes: ['省略时使用拒绝图标。'] })
    ),
    input: actionInputSchema.describe(
      parameterDescription({ description: '可选拒绝原因输入框配置。' })
    ),
    completedDescription: z.string().trim().min(1).max(240).optional(),
    disableAfterClick: z
      .boolean()
      .default(false)
      .describe(parameterDescription({ description: '点击成功后是否禁用按钮。' })),
  }),
  z.object({
    kind: z.literal('submit_input'),
    label: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .describe(parameterDescription({ description: '提交输入按钮可访问标签。' })),
    completedLabel: z.string().trim().min(1).max(40).optional(),
    icon: actionIconSchema.describe(
      parameterDescription({ description: '按钮图标。', notes: ['省略时使用输入或发送图标。'] })
    ),
    input: z
      .object({
        placeholder: z.string().trim().min(1).max(120).optional(),
        required: z.boolean().default(true),
        maxLength: z.number().int().min(1).max(2000).default(500),
      })
      .describe(parameterDescription({ description: '输入框配置。' })),
    completedDescription: z.string().trim().min(1).max(240).optional(),
    disableAfterClick: z
      .boolean()
      .default(false)
      .describe(parameterDescription({ description: '点击成功后是否禁用按钮。' })),
  }),
  z.object({
    kind: z.literal('submit_form'),
    label: z
      .string()
      .trim()
      .min(1)
      .max(40)
      .describe(parameterDescription({ description: '提交表单按钮可访问标签。' })),
    completedLabel: z.string().trim().min(1).max(40).optional(),
    icon: actionIconSchema.describe(
      parameterDescription({ description: '按钮图标。', notes: ['省略时使用发送图标。'] })
    ),
    completedDescription: z.string().trim().min(1).max(240).optional(),
    disableAfterClick: z
      .boolean()
      .default(false)
      .describe(parameterDescription({ description: '点击成功后是否禁用按钮。' })),
  }),
])

const userActionCardSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe(
        parameterDescription({ description: '稳定去重 id。', notes: ['不提供时运行时会生成。'] })
      ),
    title: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .describe(parameterDescription({ description: '卡片标题。' })),
    description: z
      .string()
      .trim()
      .min(1)
      .max(240)
      .describe(parameterDescription({ description: '卡片描述。', notes: ['保持一两句。'] })),
    tone: cardToneSchema.describe(
      parameterDescription({
        description: '卡片语义色。',
        values: [
          'info：普通信息。',
          'warning：需要谨慎。',
          'success：成功反馈。',
          'danger：高风险或拒绝。',
        ],
      })
    ),
    icon: cardIconSchema.describe(
      parameterDescription({
        description: '卡片左侧通用图标。',
        values: [
          'info：信息。',
          'warning：警告。',
          'success：成功。',
          'danger：风险。',
          'plugin：插件。',
          'plan：计划。',
          'target：目标。',
          'tool：工具。',
          'workspace：工作区。',
          'memory：记忆。',
        ],
        notes: ['不要把 action 图标 confirm/reject 填到这里。'],
      })
    ),
    blocking: z.boolean().describe(
      parameterDescription({
        description: '是否阻塞当前执行等待用户点击。',
        usage: ['任务继续依赖该操作时传 true；只是提示或可选操作时传 false。'],
      })
    ),
    actions: z
      .array(cardActionSchema)
      .min(0)
      .max(4)
      .default([])
      .describe(
        parameterDescription({
          description: '右侧动作按钮列表。',
          values: [
            'enable_prompt_features：开启插件能力。',
            'acknowledge：确认知晓。',
            'reject：拒绝或取消。',
            'submit_input：提交单项输入。',
            'submit_form：提交表单。',
          ],
          notes: ['纯信息卡可为空。'],
        })
      ),
    form: userActionFormSchema.optional().describe(
      parameterDescription({
        description: '可选结构化表单配置。',
        usage: ['仅当 actions 包含 submit_form 时使用。'],
        notes: ['复杂自由表单使用受限 JSON 字段，不再使用 XML。'],
      })
    ),
    formPreset: formPresetSchema.optional().describe(
      parameterDescription({
        description: '内置表单预设。',
        usage: ['适合低成本模型直接使用。'],
        notes: ['与 form 二选一。'],
      })
    ),
    timeoutMs: z
      .number()
      .int()
      .min(1000)
      .max(30 * 60 * 1000)
      .optional()
      .describe(
        parameterDescription({
          description: '最长显示时间，毫秒。',
          notes: [
            '到时自动消失；blocking=false 且省略时默认 20000；blocking=true 且省略时永久显示。',
          ],
        })
      ),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.blocking && isEmpty(value.actions)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['actions'],
        message: 'blocking=true 时必须提供至少一个 action，否则用户无法继续执行。',
      })
    }
    const hasSubmitFormAction = value.actions.some((action) => action.kind === 'submit_form')
    if (value.form && value.formPreset) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['formPreset'],
        message: 'form 和 formPreset 只能二选一。',
      })
    }
    if (hasSubmitFormAction && !value.form && !value.formPreset) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['form'],
        message: 'actions 包含 submit_form 时必须提供 form 或 formPreset。',
      })
    }
    if ((value.form || value.formPreset) && !hasSubmitFormAction) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['actions'],
        message: '提供表单时必须包含 submit_form action。',
      })
    }
  })

export const userActionCardsSchema = z
  .object({
    cards: z
      .array(userActionCardSchema)
      .min(1)
      .max(6)
      .describe(
        parameterDescription({
          description: '一次展示的一组用户动作卡片。',
        })
      ),
  })
  .strict()

export type ShowUserActionCardsInput = z.infer<typeof userActionCardsSchema>

const guidedUserActionCardSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe(parameterDescription({ description: '稳定去重 id。' })),
    title: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .describe(parameterDescription({ description: '卡片标题。' })),
    description: z
      .string()
      .trim()
      .min(1)
      .max(240)
      .describe(parameterDescription({ description: '卡片描述。', notes: ['保持一两句。'] })),
    tone: cardToneSchema.describe(
      parameterDescription({
        description: '卡片语义色。',
        values: [
          'info：普通信息。',
          'warning：需要谨慎。',
          'success：成功反馈。',
          'danger：高风险或拒绝。',
        ],
      })
    ),
    icon: cardIconSchema.describe(
      parameterDescription({
        description: '卡片左侧通用图标。',
        values: [
          'info：信息。',
          'warning：警告。',
          'success：成功。',
          'danger：风险。',
          'plugin：插件。',
          'plan：计划。',
          'target：目标。',
          'tool：工具。',
          'workspace：工作区。',
          'memory：记忆。',
        ],
        notes: ['不要把 action 图标 confirm/reject 填到这里。'],
      })
    ),
    blocking: z.boolean().describe(
      parameterDescription({
        description: '是否阻塞当前执行等待用户点击。',
        usage: ['任务继续依赖该操作时传 true。'],
      })
    ),
    actions: z
      .array(cardActionSchema)
      .min(0)
      .max(4)
      .default([])
      .describe(
        parameterDescription({
          description: '右侧动作按钮列表。',
          values: [
            'enable_prompt_features：开启插件能力。',
            'acknowledge：确认知晓。',
            'reject：拒绝或取消。',
            'submit_input：提交单项输入。',
            'submit_form：提交表单。',
          ],
        })
      ),
    formPreset: formPresetSchema.optional().describe(
      parameterDescription({
        description: '内置表单预设。',
        usage: ['需要表单时配合 submit_form action。'],
      })
    ),
    timeoutMs: z
      .number()
      .int()
      .min(1000)
      .max(30 * 60 * 1000)
      .optional()
      .describe(
        parameterDescription({
          description: '最长显示时间，毫秒。',
          notes: ['blocking=false 且省略时默认 20000。'],
        })
      ),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.blocking && isEmpty(value.actions)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['actions'],
        message: 'blocking=true 时必须提供至少一个 action，否则用户无法继续执行。',
      })
    }
    const hasSubmitFormAction = value.actions.some((action) => action.kind === 'submit_form')
    if (hasSubmitFormAction && !value.formPreset) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['formPreset'],
        message: 'actions 包含 submit_form 时必须提供 formPreset。',
      })
    }
    if (value.formPreset && !hasSubmitFormAction) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['actions'],
        message: '提供表单预设时必须包含 submit_form action。',
      })
    }
  })

export const guidedUserActionCardsSchema = z
  .object({
    cards: z.array(guidedUserActionCardSchema).min(1).max(6),
  })
  .strict()

const presetUserActionCardSchema = z
  .object({
    id: z.string().trim().min(1).max(120).optional(),
    kind: presetCardKindSchema.describe(
      parameterDescription({
        description: '预制卡片类型。',
        values: ['info：纯信息卡。', 'plugin：插件开启卡。', 'form：表单卡。', 'confirm：确认卡。'],
      })
    ),
    title: z.string().trim().min(1).max(80),
    description: z.string().trim().min(1).max(240),
    blocking: z
      .boolean()
      .describe(parameterDescription({ description: '是否等待用户操作后继续。' })),
    formPreset: formPresetSchema
      .optional()
      .describe(parameterDescription({ description: 'kind=form 时使用的内置表单。' })),
    promptFeatures: z.array(promptFeatureSchema).min(1).max(10).optional(),
    timeoutMs: z
      .number()
      .int()
      .min(1000)
      .max(30 * 60 * 1000)
      .optional()
      .describe(
        parameterDescription({
          description: '最长显示时间，毫秒。',
          notes: ['blocking=false 且省略时默认 20000。'],
        })
      ),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (value.kind === 'form' && !value.formPreset) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['formPreset'],
        message: 'kind=form 时必须提供 formPreset。',
      })
    }
    if (value.kind === 'plugin' && !value.promptFeatures?.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['promptFeatures'],
        message: 'kind=plugin 时必须提供 promptFeatures。',
      })
    }
  })

export const presetUserActionCardsSchema = z
  .object({
    cards: z.array(presetUserActionCardSchema).min(1).max(6),
  })
  .strict()

type PresetShowUserActionCardsInput = z.infer<typeof presetUserActionCardsSchema>

type BuildUserActionCardsError = {
  ok: false
  error: string
  reason: string
  details: string[]
}

type BuildUserActionCardsResult =
  | {
      ok: true
      cards: UserActionCard[]
    }
  | BuildUserActionCardsError

type BuildCardFormResult =
  | {
      ok: true
      form?: UserActionForm
    }
  | BuildUserActionCardsError

function buildCardForm(input: {
  form: Nullable<UserActionForm>
  formPreset: Nullable<string>
}): BuildCardFormResult {
  if (input.form) return { ok: true, form: input.form }

  if (input.formPreset) {
    const preset = getUserActionFormPreset(input.formPreset)
    if (!preset)
      return {
        ok: false,
        error: 'unknown_form_preset',
        reason: `未知表单预设：${input.formPreset}。`,
        details: [`可用预设：${UserActionFormPresetIds.join(', ')}`],
      }

    return { ok: true, form: preset }
  }
  return { ok: true }
}

export function buildUserActionCards(input: ShowUserActionCardsInput): BuildUserActionCardsResult {
  const createdAt = Date.now()
  const cards: UserActionCard[] = []

  for (const [index, card] of input.cards.entries()) {
    const formResult = buildCardForm({
      form: toNullable(card.form),
      formPreset: toNullable(card.formPreset),
    })
    if (!formResult.ok) return formResult

    cards.push({
      id: card.id?.trim() || `user-action-card:${createdAt}:${index}`,
      title: card.title,
      description: card.description,
      tone: card.tone,
      icon: card.icon,
      blocking: card.blocking,
      actions: card.actions,
      form: formResult.form,
      // **不给非阻塞卡兜底 timeoutMs**：`timeoutMs` 现在只表达"真超时"（到点结算 + 回
      // `actionKind:'timeout'` + 按钮永久失效），必须由调用方显式声明。非阻塞卡的防堆积是纯展示的
      // 自动折叠，由渲染层自己按 20s 收起并留展开入口，既不结算也不落盘——离开工位 21 秒回来
      // 那张"批准开启插件"不该已经永久灰掉。
      timeoutMs: card.timeoutMs,
      createdAt,
    })
  }

  return { ok: true, cards }
}

/**
 * 结果里 `actionKind` 的合法闭集。
 *
 * **从 {@link cardActionSchema} 反查**而不是手抄一份枚举：卡片动作是 schema 说了算的，
 * 手抄的第二份会在加动作那天悄悄落后——结果解析把新动作整条丢弃，表现为"用户点了但 agent 没收到"。
 * `timeout`/`skip` 不是用户动作而是宿主替用户给出的收尾态，schema 里没有，只能在这里补。
 */
const UserActionResultKinds = new Set<UserActionCardResult['actionKind']>([
  ...cardActionSchema.options.map((option) => option.shape.kind.value),
  'timeout',
  'skip',
])

function isUserActionResultKind(value: unknown): value is UserActionCardResult['actionKind'] {
  return isString(value) && UserActionResultKinds.has(value as UserActionCardResult['actionKind'])
}

/** 卡片自己声明的动作 kind（不含 `timeout`/`skip` 这类宿主收尾态）。 */
type CardActionKind = z.infer<typeof cardActionSchema>['kind']

/** 代点一条动作等于表达哪种意图。 */
type CardActionHeadlessIntent = 'approve' | 'reject'

/** 一条卡片动作的 headless 代点声明。 */
interface CardActionHeadlessPolicy {
  /** 代点它算「批准」还是「拒绝」。 */
  intent: CardActionHeadlessIntent
  /** 是否需要用户填的载荷（表单值 / 输入文本）；这类值编不出来，一律不代点。 */
  requiresPayload: boolean
}

/**
 * 卡片动作 kind 的 **headless 代点声明表** —— 声明跟着定义走，不许在调用点另写一份。
 *
 * 判据：这些 kind 由本文件的 {@link cardActionSchema} 定义，"能不能被 headless 代点、代点算
 * 批准还是拒绝、要不要载荷"是 kind **自身**的属性。hook 的 `resolve_confirmation` 曾在调用点
 * 写死「批准→acknowledge / 拒绝→reject」两条，于是真实卡型一个都没覆盖到：
 * - preset 确认卡（{@link normalizePresetUserActionCards}）只产出 `acknowledge`，拒绝补不出；
 * - 插件卡的批准位是 `enable_prompt_features`，批准补不出 → 一个能力都没开却回 `approved:true`；
 * - `interaction:ask_user` 卡只有 `submit_form`，两个方向都补不出。
 *
 * 而「补不出来」在旧实现里**不报错也不改结论**，是最坏的一格。
 *
 * `satisfies Record<CardActionKind, …>` 就是这张表的门：新增动作 kind 却不声明它的代点语义
 * 会当场编译红，不会再悄悄漏成"点不动"。
 */
const CardActionHeadlessPolicies = {
  acknowledge: { intent: 'approve', requiresPayload: false },
  // 载荷（要开哪些能力）烘在 action.promptFeatures 里，代点不需要编造任何用户输入。
  enable_prompt_features: { intent: 'approve', requiresPayload: false },
  // 可选的 input 只承载拒绝理由，缺席时理由由信封级 rejectionMessage 兜底，故不算载荷。
  reject: { intent: 'reject', requiresPayload: false },
  submit_input: { intent: 'approve', requiresPayload: true },
  submit_form: { intent: 'approve', requiresPayload: true },
} satisfies Record<CardActionKind, CardActionHeadlessPolicy>

const CardActionHeadlessPolicyByKind = new Map<string, CardActionHeadlessPolicy>(
  Object.entries(CardActionHeadlessPolicies)
)

/** 代点不出来的两种原因（回执与工具结果都要能说出是哪一种）。 */
export type HeadlessCardActionGapReason =
  /** 卡片动作面里没有一条表达该意图（如只有 `acknowledge` 的确认卡收到「拒绝」）。 */
  | 'no_matching_action'
  /** 有同向动作但需要用户载荷（`submit_form` / `submit_input`）——值交调用方显式给。 */
  | 'requires_payload'

/** 选中一条可代点动作，或说明为什么选不出。 */
export type HeadlessCardActionSelection =
  | { actionKind: UserActionCardResult['actionKind']; gapReason: null }
  | { actionKind: null; gapReason: HeadlessCardActionGapReason }

/**
 * 按卡片的**真实动作面**选一条可无载荷代点的动作。
 *
 * 选不出时必须把原因交出去：headless 回执与工具结果都要能说清"这张卡没被点过"，而不是
 * 回一个 `approved:true` 让模型拿着空手继续推进。
 */
export function selectHeadlessCardAction(
  actionKinds: readonly string[],
  intent: CardActionHeadlessIntent
): HeadlessCardActionSelection {
  let blockedByPayload = false
  for (const kind of actionKinds) {
    const policy = CardActionHeadlessPolicyByKind.get(kind)
    if (!policy || policy.intent !== intent) continue
    if (policy.requiresPayload) {
      blockedByPayload = true
      continue
    }
    // 表的 key 就是 schema 的 kind，必落在结果闭集内；复用同一个守卫收窄，不另开断言。
    if (isUserActionResultKind(kind)) return { actionKind: kind, gapReason: null }
  }

  return {
    actionKind: null,
    gapReason: blockedByPayload ? 'requires_payload' : 'no_matching_action',
  }
}

/**
 * 该 kind 是不是「卡片自己声明的动作」。
 *
 * headless 只接受这些：`timeout` / `skip` 是宿主替用户给出的收尾态，让外部代点等于伪造
 * 一句"用户超时了"。
 */
export function isDrivableCardActionKind(
  value: string
): value is UserActionCardResult['actionKind'] {
  return CardActionHeadlessPolicyByKind.has(value)
}

export function hasBlockingUserActionCard(input: ShowUserActionCardsInput): boolean {
  return input.cards.some((card) => card.blocking)
}

export function buildConfirmationMessage(cards: UserActionCard[]): string {
  return cards
    .map((card, index) =>
      [`${index + 1}. ${card.title}`, card.description].filter((part) => !isBlank(part)).join('\n')
    )
    .join('\n\n')
}

function normalizeResultValues(value: unknown): Record<string, UserActionFormValue> | undefined {
  if (!isPlainObject(value)) return undefined

  const entries = Object.entries(value).flatMap(
    ([key, item]): Array<[string, UserActionFormValue]> => {
      if (isString(item) || isNumber(item) || isBoolean(item)) return [[key, item]]
      if (isArray(item) && item.every((entry) => isString(entry))) return [[key, item]]
      return []
    }
  )

  return Object.fromEntries(entries)
}

/** `decision.message` 解码后的两块内容。 */
interface ConfirmationDecisionMessage {
  /** 逐卡结果的原始条目（没有信封时为空数组）。 */
  cardResults: unknown[]
  /** 用户写的整体拒绝理由（信封键或裸字符串）。 */
  rejectionMessage: Nullable<string>
}

/**
 * `decision.message` 有**两种形态**，这里统一解码成一份。
 *
 * - 形态一 = 结构化信封 JSON：内核在**带卡结果**时序列化，含 `userActionCardResults` 与
 *   `rejectionMessage` 两个键（并存，不二选一）。
 * - 形态二 = 用户写的一句拒绝理由**裸字符串**：一条卡结果都没有时内核原样下发。
 *
 * 只认形态一是真踩过的坑：`reject --session S "先别动生产库"` 这类简写在补不出卡结果时走形态
 * 二，旧实现直接 `JSON.parse` 抛错、catch 里 warn 一句返回空数组——**理由既不进模型也不进任何
 * 账**，而 headless 回执还报 `rejectionMessageSent:true`。所以裸串不进 `JSON.parse`（它本来就
 * 不是 JSON），直接当理由读；`{` 开头却解不动才算真坏，记一条日志并把原文留给下游。
 */
function decodeConfirmationDecisionMessage(message: Nullable<string>): ConfirmationDecisionMessage {
  const trimmed = message?.trim()
  if (!trimmed) return { cardResults: [], rejectionMessage: null }
  if (!trimmed.startsWith('{')) return { cardResults: [], rejectionMessage: trimmed }

  try {
    const parsed: unknown = JSON.parse(trimmed)
    if (!isPlainObject(parsed)) return { cardResults: [], rejectionMessage: trimmed }

    const results = parsed.userActionCardResults
    return {
      cardResults: isArray(results) ? results : [],
      rejectionMessage: toNullable(optionalWhen(isString, parsed.rejectionMessage)),
    }
  } catch (error) {
    Log.tag('interaction:show_action_cards').warn('解析用户动作卡片结果失败', {
      error: String(error),
    })
    return { cardResults: [], rejectionMessage: trimmed }
  }
}

export function readActionCardResults(message: Nullable<string>): UserActionCardResult[] {
  const decoded = decodeConfirmationDecisionMessage(message)
  // 信封级拒绝理由用作逐卡 message 的兜底：「为什么被拒」是模型继续决策的唯一依据，而按卡填
  // 理由是 UI 表单才有的能力——headless 与产品里的"整体拒绝 + 一句话理由"本来就没有逐卡载荷，
  // 不兜底就等于理由到不了模型。
  //
  // 只兜**未批准**的卡：`message` 在批准侧承载的是用户填的内容（submit_input/submit_form 的
  // 输入值），把一句拒绝理由盖上去等于伪造用户输入。混合批（批一张退一张 + 给了理由）就是
  // 这个边界的现实形态。
  const envelopeRejectionMessage = toOptional(decoded.rejectionMessage)
  return decoded.cardResults.flatMap((item): UserActionCardResult[] => {
    if (!isPlainObject(item)) return []
    // 三个必填字段任一缺失即整条丢弃：半条结果比没有结果更危险——
    // 缺 approved 的条目会被下游按"未批准"读，等于把用户的批准悄悄吞掉。
    const { cardId, actionKind, approved } = item
    if (!isString(cardId) || !isUserActionResultKind(actionKind) || !isBoolean(approved)) return []

    return [
      {
        cardId,
        actionKind,
        approved,
        message: optionalWhen(
          isString,
          item.message,
          optionalWhen(!approved, envelopeRejectionMessage)
        ),
        values: normalizeResultValues(item.values),
        timedOut: isTrue(item.timedOut),
      },
    ]
  })
}

/**
 * 「用户为什么拒绝」这一句人话——两条通路统一出口。
 *
 * 带卡结果时它住在信封的 `rejectionMessage` 键里（同时给未批准的卡兜底，见
 * {@link readActionCardResults}）；一条卡结果都没有时 `decision.message` 本身就是它。
 * 读卡的工具**必须**把它交给模型：「别在生产库上跑，改成 dry-run」这种指令正是模型该收到的
 * 下一步依据，而 `readActionCardResults` 的返回里装不下"没有任何卡结果时的整体理由"。
 */
export function readConfirmationRejectionMessage(message: Nullable<string>): Nullable<string> {
  return decodeConfirmationDecisionMessage(message).rejectionMessage
}

export function getUnavailablePromptFeatureActions(
  cards: UserActionCard[],
  ctx: ToolContext
): ChatPromptFeatureId[] {
  return [
    ...new Set(
      cards
        .flatMap((card) =>
          card.actions.flatMap((action) =>
            action.kind === 'enable_prompt_features' ? action.promptFeatures : []
          )
        )
        .filter((feature) => !ctx.promptFeatures.isAvailable(feature))
    ),
  ]
}

export function enablePromptFeatureActions(
  cards: UserActionCard[],
  results: UserActionCardResult[],
  ctx: ToolContext
): ChatPromptFeatureId[] {
  const approvedCardIds = new Set(
    results.filter((result) => result.approved).map((result) => result.cardId)
  )
  const requestedFeatures = cards
    .filter((card) => approvedCardIds.has(card.id))
    .flatMap((card) =>
      card.actions.flatMap((action) =>
        action.kind === 'enable_prompt_features' ? action.promptFeatures : []
      )
    ) as ChatPromptFeatureId[]
  const features = requestedFeatures.filter((feature) => ctx.promptFeatures.isAvailable(feature))

  if (isEmpty(features)) return ctx.codingSession.getEnabledPromptFeatures()

  const categories = getDesktopToolCategoriesForPromptFeatures(features)
  if (!isEmpty(categories)) {
    ctx.codingSession.enableToolCategories(categories, '用户确认动作卡组')
  }

  return ctx.codingSession.enablePromptFeatures(features, '用户确认动作卡组')
}

function normalizePresetCardTone(
  kind: PresetShowUserActionCardsInput['cards'][number]['kind']
): ShowUserActionCardsInput['cards'][number]['tone'] {
  return kind === 'plugin' ? 'warning' : 'info'
}

function normalizePresetCardIcon(
  kind: PresetShowUserActionCardsInput['cards'][number]['kind']
): ShowUserActionCardsInput['cards'][number]['icon'] {
  switch (kind) {
    case 'plugin': {
      return 'plugin'
    }
    case 'form': {
      return 'tool'
    }
    default: {
      return 'info'
    }
  }
}

export function normalizePresetUserActionCards(
  input: PresetShowUserActionCardsInput
): ShowUserActionCardsInput {
  return {
    cards: input.cards.map((card) => {
      const actions: ShowUserActionCardsInput['cards'][number]['actions'] = []
      if (card.formPreset) {
        const preset = getUserActionFormPreset(card.formPreset)
        actions.push({
          kind: 'submit_form',
          label: preset?.submitLabel ?? '提交',
          completedLabel: '已提交',
          disableAfterClick: false,
        })
      } else if (card.promptFeatures?.length) {
        actions.push({
          kind: 'enable_prompt_features',
          label: '批准',
          completedLabel: '已批准',
          icon: 'confirm',
          promptFeatures: card.promptFeatures,
          disableAfterClick: true,
        })
        actions.push({
          kind: 'reject',
          label: '拒绝',
          completedLabel: '已拒绝',
          disableAfterClick: false,
        })
      } else if (card.blocking) {
        actions.push({
          kind: 'acknowledge',
          label: '继续',
          completedLabel: '已确认',
          disableAfterClick: false,
        })
      }

      return {
        id: card.id,
        title: card.title,
        description: card.description,
        tone: normalizePresetCardTone(card.kind),
        icon: normalizePresetCardIcon(card.kind),
        blocking: card.blocking,
        actions,
        formPreset: card.formPreset,
        timeoutMs: card.timeoutMs,
      }
    }),
  }
}
