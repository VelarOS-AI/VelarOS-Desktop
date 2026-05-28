import { z } from 'zod'

import {
  getToolCategoriesForPromptFeatures,
  PluginPromptFeatures,
} from '@velaros/core/constants/promptFeatures'

import { AppError } from '@shared/error'
import type {
  ChatPromptFeatureId,
  UserActionCard,
  UserActionCardResult,
  UserActionForm,
  UserActionFormValue,
} from '@shared/types'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { ToolContext, VelaTool } from '../../ToolTypes'

import { getUserActionFormPreset, UserActionFormPresetIds } from './UserActionFormPresets'
import { parseUserActionFormXml } from './UserActionFormXml'

interface ParsedUserActionCardResults {
  userActionCardResults?: any
}

export const promptFeatureSchema = z.enum(
  PluginPromptFeatures as [ChatPromptFeatureId, ...ChatPromptFeatureId[]]
)
export const cardToneSchema = z.enum(['info', 'warning', 'success', 'danger']).default('info')
export const cardIconSchema = z
  .enum(['info', 'warning', 'success', 'danger', 'plugin', 'tool', 'workspace', 'memory'])
  .default('info')
export const actionIconSchema = z
  .enum(['confirm', 'plugin', 'open', 'send', 'reject', 'input', 'tool', 'workspace', 'memory'])
  .optional()
export const actionInputSchema = z
  .object({
    placeholder: z.string().trim().min(1).max(120).optional(),
    required: z.boolean().default(false),
    maxLength: z.number().int().min(1).max(2000).default(500),
  })
  .optional()
export const formPresetSchema = z.enum(UserActionFormPresetIds)
export const presetCardKindSchema = z.enum(['info', 'plugin', 'form', 'confirm']).default('info')
export const DefaultNonBlockingCardTimeoutMs = 20_000
export const cardActionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('enable_prompt_features'),
    label: z.string().trim().min(1).max(40).describe(parameterDescription({ description: '按钮可访问标签。' })),
    completedLabel: z.string().trim().min(1).max(40).optional(),
    icon: actionIconSchema.describe(
      parameterDescription({
        description: '按钮图标。',
        values: [
          'confirm：确认图标。',
          'plugin：插件图标。',
          'open：打开图标。',
          'send：发送图标。',
          'reject：拒绝图标。',
          'input：输入图标。',
          'tool：工具图标。',
          'workspace：工作区图标。',
          'memory：记忆图标。',
        ],
        notes: ['省略时按动作语义选择。'],
      })
    ),
    promptFeatures: z
      .array(promptFeatureSchema)
      .min(1)
      .max(10)
      .describe(parameterDescription({ description: '点击后开启的插件或 prompt feature。' })),
    completedDescription: z.string().trim().min(1).max(240).optional(),
    disableAfterClick: z.boolean().default(false).describe(parameterDescription({ description: '点击成功后是否禁用按钮。' })),
  }),
  z.object({
    kind: z.literal('acknowledge'),
    label: z.string().trim().min(1).max(40).describe(parameterDescription({ description: '按钮可访问标签。' })),
    completedLabel: z.string().trim().min(1).max(40).optional(),
    icon: actionIconSchema.describe(parameterDescription({ description: '按钮图标。', notes: ['省略时按动作语义选择。'] })),
    completedDescription: z.string().trim().min(1).max(240).optional(),
    disableAfterClick: z.boolean().default(false).describe(parameterDescription({ description: '点击成功后是否禁用按钮。' })),
  }),
  z.object({
    kind: z.literal('reject'),
    label: z.string().trim().min(1).max(40).describe(parameterDescription({ description: '拒绝按钮可访问标签。' })),
    completedLabel: z.string().trim().min(1).max(40).optional(),
    icon: actionIconSchema.describe(parameterDescription({ description: '按钮图标。', notes: ['省略时使用拒绝图标。'] })),
    input: actionInputSchema.describe(parameterDescription({ description: '可选拒绝原因输入框配置。' })),
    completedDescription: z.string().trim().min(1).max(240).optional(),
    disableAfterClick: z.boolean().default(false).describe(parameterDescription({ description: '点击成功后是否禁用按钮。' })),
  }),
  z.object({
    kind: z.literal('submit_input'),
    label: z.string().trim().min(1).max(40).describe(parameterDescription({ description: '提交输入按钮可访问标签。' })),
    completedLabel: z.string().trim().min(1).max(40).optional(),
    icon: actionIconSchema.describe(parameterDescription({ description: '按钮图标。', notes: ['省略时使用输入或发送图标。'] })),
    input: z
      .object({
        placeholder: z.string().trim().min(1).max(120).optional(),
        required: z.boolean().default(true),
        maxLength: z.number().int().min(1).max(2000).default(500),
      })
      .describe(parameterDescription({ description: '输入框配置。' })),
    completedDescription: z.string().trim().min(1).max(240).optional(),
    disableAfterClick: z.boolean().default(false).describe(parameterDescription({ description: '点击成功后是否禁用按钮。' })),
  }),
  z.object({
    kind: z.literal('submit_form'),
    label: z.string().trim().min(1).max(40).describe(parameterDescription({ description: '提交表单按钮可访问标签。' })),
    completedLabel: z.string().trim().min(1).max(40).optional(),
    icon: actionIconSchema.describe(parameterDescription({ description: '按钮图标。', notes: ['省略时使用发送图标。'] })),
    completedDescription: z.string().trim().min(1).max(240).optional(),
    disableAfterClick: z.boolean().default(false).describe(parameterDescription({ description: '点击成功后是否禁用按钮。' })),
  }),
])

export const userActionCardSchema = z
  .object({
    id: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .optional()
      .describe(parameterDescription({ description: '稳定去重 id。', notes: ['不提供时运行时会生成。'] })),
    title: z.string().trim().min(1).max(80).describe(parameterDescription({ description: '卡片标题。' })),
    description: z.string().trim().min(1).max(240).describe(parameterDescription({ description: '卡片描述。', notes: ['保持一两句。'] })),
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
          'tool：工具。',
          'workspace：工作区。',
          'memory：记忆。',
        ],
        notes: ['不要把 action 图标 confirm/reject 填到这里。'],
      })
    ),
    blocking: z
      .boolean()
      .describe(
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
    formXml: z
      .string()
      .trim()
      .min(1)
      .max(8000)
      .optional()
      .describe(
        parameterDescription({
          description: '可选表单 XML。',
          usage: ['仅当 actions 包含 submit_form 时使用。'],
          notes: ['根节点为 <form>，子节点为 <field>。'],
        })
      ),
    formPreset: formPresetSchema
      .optional()
      .describe(
        parameterDescription({
          description: '内置表单预设。',
          usage: ['适合低成本模型直接使用。'],
          notes: ['与 formXml 二选一。'],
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
          notes: ['到时自动消失；blocking=false 且省略时默认 20000；blocking=true 且省略时永久显示。'],
        })
      ),
  })
  .superRefine((value, ctx) => {
    if (value.blocking && value.actions.isEmpty) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['actions'],
        message: 'blocking=true 时必须提供至少一个 action，否则用户无法继续执行。',
      })
    }
    const hasSubmitFormAction = value.actions.some((action) => action.kind === 'submit_form')
    if (value.formXml && value.formPreset) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['formPreset'],
        message: 'formXml 和 formPreset 只能二选一。',
      })
    }
    if (hasSubmitFormAction && !value.formXml && !value.formPreset) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['formXml'],
        message: 'actions 包含 submit_form 时必须提供 formXml 或 formPreset。',
      })
    }
    if ((value.formXml || value.formPreset) && !hasSubmitFormAction) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['actions'],
        message: '提供表单时必须包含 submit_form action。',
      })
    }
  })

export const userActionCardsSchema = z.object({
  cards: z.array(userActionCardSchema).min(1).max(6).describe(
    parameterDescription({
      description: '一次展示的一组用户动作卡片。',
    })
  ),
})

export type ShowUserActionCardsInput = z.infer<typeof userActionCardsSchema>

export const guidedUserActionCardSchema = z
  .object({
    id: z.string().trim().min(1).max(120).optional().describe(parameterDescription({ description: '稳定去重 id。' })),
    title: z.string().trim().min(1).max(80).describe(parameterDescription({ description: '卡片标题。' })),
    description: z.string().trim().min(1).max(240).describe(parameterDescription({ description: '卡片描述。', notes: ['保持一两句。'] })),
    tone: cardToneSchema.describe(parameterDescription({ description: '卡片语义色。', values: ['info：普通信息。', 'warning：需要谨慎。', 'success：成功反馈。', 'danger：高风险或拒绝。'] })),
    icon: cardIconSchema.describe(
      parameterDescription({
        description: '卡片左侧通用图标。',
        values: ['info：信息。', 'warning：警告。', 'success：成功。', 'danger：风险。', 'plugin：插件。', 'tool：工具。', 'workspace：工作区。', 'memory：记忆。'],
        notes: ['不要把 action 图标 confirm/reject 填到这里。'],
      })
    ),
    blocking: z.boolean().describe(parameterDescription({ description: '是否阻塞当前执行等待用户点击。', usage: ['任务继续依赖该操作时传 true。'] })),
    actions: z
      .array(cardActionSchema)
      .min(0)
      .max(4)
      .default([])
      .describe(
        parameterDescription({
          description: '右侧动作按钮列表。',
          values: ['enable_prompt_features：开启插件能力。', 'acknowledge：确认知晓。', 'reject：拒绝或取消。', 'submit_input：提交单项输入。', 'submit_form：提交表单。'],
        })
      ),
    formPreset: formPresetSchema
      .optional()
      .describe(parameterDescription({ description: '内置表单预设。', usage: ['需要表单时配合 submit_form action。'] })),
    timeoutMs: z
      .number()
      .int()
      .min(1000)
      .max(30 * 60 * 1000)
      .optional()
      .describe(parameterDescription({ description: '最长显示时间，毫秒。', notes: ['blocking=false 且省略时默认 20000。'] })),
  })
  .superRefine((value, ctx) => {
    if (value.blocking && value.actions.isEmpty) {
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

export const guidedUserActionCardsSchema = z.object({
  cards: z.array(guidedUserActionCardSchema).min(1).max(6),
})

export type GuidedShowUserActionCardsInput = z.infer<typeof guidedUserActionCardsSchema>

export const presetUserActionCardSchema = z
  .object({
    id: z.string().trim().min(1).max(120).optional(),
    kind: presetCardKindSchema.describe(
      parameterDescription({
        description: '预制卡片类型。',
        values: [
          'info：纯信息卡。',
          'plugin：插件开启卡。',
          'form：表单卡。',
          'confirm：确认卡。',
        ],
      })
    ),
    title: z.string().trim().min(1).max(80),
    description: z.string().trim().min(1).max(240),
    blocking: z.boolean().describe(parameterDescription({ description: '是否等待用户操作后继续。' })),
    formPreset: formPresetSchema.optional().describe(parameterDescription({ description: 'kind=form 时使用的内置表单。' })),
    promptFeatures: z.array(promptFeatureSchema).min(1).max(10).optional(),
    timeoutMs: z
      .number()
      .int()
      .min(1000)
      .max(30 * 60 * 1000)
      .optional()
      .describe(parameterDescription({ description: '最长显示时间，毫秒。', notes: ['blocking=false 且省略时默认 20000。'] })),
  })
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

export const presetUserActionCardsSchema = z.object({
  cards: z.array(presetUserActionCardSchema).min(1).max(6),
})

export type PresetShowUserActionCardsInput = z.infer<typeof presetUserActionCardsSchema>

export type BuildUserActionCardsError = {
  ok: false
  error: string
  reason: string
  details: string[]
}

export type BuildUserActionCardsResult =
  | {
      ok: true
      cards: UserActionCard[]
    }
  | BuildUserActionCardsError

export type BuildCardFormResult =
  | {
      ok: true
      form?: UserActionForm
    }
  | BuildUserActionCardsError

export function buildCardForm(input: {
  formXml: Nullable<string>
  formPreset: Nullable<string>
}): BuildCardFormResult {
  if (input.formPreset) {
    const preset = getUserActionFormPreset(input.formPreset)
    if (!preset) {
      return {
        ok: false,
        error: 'unknown_form_preset',
        reason: `未知表单预设：${input.formPreset}。`,
        details: [`可用预设：${UserActionFormPresetIds.join(', ')}`],
      }
    }

    return { ok: true, form: preset }
  }

  const formXml = input.formXml
  if (!formXml) {
    return { ok: true }
  }

  const parsed = parseUserActionFormXml(formXml)
  if (!parsed.ok) {
    return {
      ok: false,
      error: 'invalid_form_xml',
      reason: parsed.reason,
      details: parsed.details,
    }
  }

  return { ok: true, form: parsed.form }
}

export function buildUserActionCards(input: ShowUserActionCardsInput): BuildUserActionCardsResult {
  const createdAt = Date.now()
  const cards: UserActionCard[] = []

  for (const [index, card] of input.cards.entries()) {
    const formResult = buildCardForm({
      formXml: toNullable(card.formXml),
      formPreset: toNullable(card.formPreset),
    })
    if (!formResult.ok) {
      return formResult
    }

    cards.push({
      id: card.id?.trim() || `user-action-card:${createdAt}:${index}`,
      title: card.title,
      description: card.description,
      tone: card.tone,
      icon: card.icon,
      blocking: card.blocking,
      actions: card.actions,
      form: formResult.form,
      timeoutMs: card.timeoutMs ?? (optionalWhen(!card.blocking, DefaultNonBlockingCardTimeoutMs)),
      createdAt,
    })
  }

  return { ok: true, cards }
}

export function buildConfirmationMessage(cards: UserActionCard[]): string {
  return cards
    .map((card, index) =>
      [`${index + 1}. ${card.title}`, card.description].filter((part) => !part.isBlank).join('\n')
    )
    .join('\n\n')
}

export function normalizeResultValues(value: any): Record<string, UserActionFormValue> | undefined {
  if (!isPlainObject(value)) {
    return undefined
  }

  const entries = Object.entries(value).flatMap(
    ([key, item]): Array<[string, UserActionFormValue]> => {
      if (isString(item) || isNumber(item) || isBoolean(item)) {
        return [[key, item]]
      }
      if (isArray(item) && item.every((entry) => isString(entry))) {
        return [[key, item]]
      }
      return []
    }
  )

  return Object.fromEntries(entries)
}

export function readActionCardResults(message: Nullable<string>): UserActionCardResult[] {
  if (!message) {
    return []
  }

  try {
    const parsed = JSON.parse(message)
    const record = isPlainObject(parsed) ? (parsed as ParsedUserActionCardResults) : null
    return isArray(record?.userActionCardResults)
      ? record.userActionCardResults.flatMap((item: any): UserActionCardResult[] => {
          if (!isPlainObject(item)) {
            return []
          }
          const record = item as Partial<UserActionCardResult>
          return isString(record.cardId) &&
            isString(record.actionKind) &&
            isBoolean(record.approved)
            ? [
                {
                  cardId: record.cardId,
                  actionKind: record.actionKind,
                  approved: record.approved,
                  message: optionalWhen(isString, record.message),
                  values: normalizeResultValues(record.values),
                  timedOut: !!record.timedOut,
                },
              ]
            : []
        })
      : []
  } catch (error) {
    Log.tag('show_user_action_cards').warn('解析用户动作卡片结果失败', { error: String(error) })
    return []
  }
}

export function enablePromptFeatureActions(
  cards: UserActionCard[],
  results: UserActionCardResult[],
  ctx: ToolContext
): ChatPromptFeatureId[] {
  const approvedCardIds = new Set(
    results.filter((result) => result.approved).map((result) => result.cardId)
  )
  const features = cards
    .filter((card) => approvedCardIds.has(card.id))
    .flatMap((card) =>
      card.actions.flatMap((action) =>
        action.kind === 'enable_prompt_features' ? action.promptFeatures : []
      )
    ) as ChatPromptFeatureId[]

  if (features.isEmpty) {
    return ctx.codingSession.getEnabledPromptFeatures()
  }

  const categories = getToolCategoriesForPromptFeatures(features)
  if (!categories.isEmpty) {
    ctx.codingSession.enableToolCategories(categories, '用户确认动作卡组')
  }

  return ctx.codingSession.enablePromptFeatures(features, '用户确认动作卡组')
}

export function normalizePresetCardTone(
  kind: PresetShowUserActionCardsInput['cards'][number]['kind']
): ShowUserActionCardsInput['cards'][number]['tone'] {
  if (kind === 'plugin') return 'warning'
  if (kind === 'confirm') return 'info'
  return 'info'
}

export function normalizePresetCardIcon(
  kind: PresetShowUserActionCardsInput['cards'][number]['kind']
): ShowUserActionCardsInput['cards'][number]['icon'] {
  if (kind === 'plugin') return 'plugin'
  if (kind === 'form') return 'tool'
  return 'info'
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
          label: '开启',
          completedLabel: '已开启',
          promptFeatures: card.promptFeatures,
          disableAfterClick: true,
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

export function normalizeGuidedUserActionCards(
  input: GuidedShowUserActionCardsInput
): ShowUserActionCardsInput {
  return { cards: input.cards }
}

export const showUserActionCardsDescription = toolDescription({
  categoryId: 'general',
  description: '展示一组通用用户动作卡片。',
  suitable: ['需要请求用户确认、开启插件、收集输入或展示可选操作。'],
  forbidden: ['不要把它当作普通通知刷屏；没有用户决策价值时不要调用。'],
  protocol: ['需要表单时传 formPreset 或 formXml，并提供 submit_form action。'],
  usage: ['传 cards；每张卡显式设置 blocking 和 actions。'],
  examples: ['请求确认：show_user_action_cards({ cards: [{ title: "确认", description: "...", tone: "warning", blocking: true, actions: [...] }] })。'],
  notes: ['存在 blocking 卡时会等待用户完成、拒绝或超时后返回。'],
})
