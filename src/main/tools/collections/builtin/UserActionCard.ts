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
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { ToolContext, VelaTool } from '../../ToolTypes'

import { getUserActionFormPreset, UserActionFormPresetIds } from './UserActionFormPresets'
import { parseUserActionFormXml } from './UserActionFormXml'

const promptFeatureSchema = z.enum(
  PluginPromptFeatures as [ChatPromptFeatureId, ...ChatPromptFeatureId[]]
)
const cardToneSchema = z.enum(['info', 'warning', 'success', 'danger']).default('info')
const cardIconSchema = z
  .enum(['info', 'warning', 'success', 'danger', 'plugin', 'tool', 'workspace', 'memory'])
  .default('info')
const actionIconSchema = z
  .enum(['confirm', 'plugin', 'open', 'send', 'reject', 'input', 'tool', 'workspace', 'memory'])
  .optional()
const actionInputSchema = z
  .object({
    placeholder: z.string().trim().min(1).max(120).optional(),
    required: z.boolean().default(false),
    maxLength: z.number().int().min(1).max(2000).default(500),
  })
  .optional()
const formPresetSchema = z.enum(UserActionFormPresetIds)
const presetCardKindSchema = z.enum(['info', 'plugin', 'form', 'confirm']).default('info')
const DefaultNonBlockingCardTimeoutMs = 20_000
const cardActionSchema = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('enable_prompt_features'),
    label: z.string().trim().min(1).max(40).describe('按钮可访问标签。'),
    completedLabel: z.string().trim().min(1).max(40).optional(),
    icon: actionIconSchema.describe('按钮图标；省略时按动作语义选择。'),
    promptFeatures: z
      .array(promptFeatureSchema)
      .min(1)
      .max(10)
      .describe('点击后开启的插件/prompt feature。'),
    completedDescription: z.string().trim().min(1).max(240).optional(),
    disableAfterClick: z.boolean().default(false).describe('点击成功后是否禁用按钮。'),
  }),
  z.object({
    kind: z.literal('acknowledge'),
    label: z.string().trim().min(1).max(40).describe('按钮可访问标签。'),
    completedLabel: z.string().trim().min(1).max(40).optional(),
    icon: actionIconSchema.describe('按钮图标；省略时按动作语义选择。'),
    completedDescription: z.string().trim().min(1).max(240).optional(),
    disableAfterClick: z.boolean().default(false).describe('点击成功后是否禁用按钮。'),
  }),
  z.object({
    kind: z.literal('reject'),
    label: z.string().trim().min(1).max(40).describe('拒绝按钮可访问标签。'),
    completedLabel: z.string().trim().min(1).max(40).optional(),
    icon: actionIconSchema.describe('按钮图标；省略时使用拒绝图标。'),
    input: actionInputSchema.describe('可选拒绝原因输入框配置。'),
    completedDescription: z.string().trim().min(1).max(240).optional(),
    disableAfterClick: z.boolean().default(false).describe('点击成功后是否禁用按钮。'),
  }),
  z.object({
    kind: z.literal('submit_input'),
    label: z.string().trim().min(1).max(40).describe('提交输入按钮可访问标签。'),
    completedLabel: z.string().trim().min(1).max(40).optional(),
    icon: actionIconSchema.describe('按钮图标；省略时使用输入/发送图标。'),
    input: z
      .object({
        placeholder: z.string().trim().min(1).max(120).optional(),
        required: z.boolean().default(true),
        maxLength: z.number().int().min(1).max(2000).default(500),
      })
      .describe('输入框配置。'),
    completedDescription: z.string().trim().min(1).max(240).optional(),
    disableAfterClick: z.boolean().default(false).describe('点击成功后是否禁用按钮。'),
  }),
  z.object({
    kind: z.literal('submit_form'),
    label: z.string().trim().min(1).max(40).describe('提交表单按钮可访问标签。'),
    completedLabel: z.string().trim().min(1).max(40).optional(),
    icon: actionIconSchema.describe('按钮图标；省略时使用发送图标。'),
    completedDescription: z.string().trim().min(1).max(240).optional(),
    disableAfterClick: z.boolean().default(false).describe('点击成功后是否禁用按钮。'),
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
      .describe('稳定去重 id；不提供时运行时会生成。'),
    title: z.string().trim().min(1).max(80).describe('卡片标题。'),
    description: z.string().trim().min(1).max(240).describe('卡片描述，保持一两句。'),
    tone: cardToneSchema.describe('卡片语义色。'),
    icon: cardIconSchema.describe(
      '卡片左侧通用图标，只能是 info、warning、success、danger、plugin、tool、workspace、memory。不要把 action 图标 confirm/reject 填到这里。'
    ),
    blocking: z
      .boolean()
      .describe(
        '是否阻塞当前执行等待用户点击。必须显式传 true 或 false：任务继续依赖该操作时传 true；只是提示或可选操作时传 false。'
      ),
    actions: z
      .array(cardActionSchema)
      .min(0)
      .max(4)
      .default([])
      .describe(
        '右侧动作按钮列表。action.kind 只能是 enable_prompt_features、acknowledge、reject、submit_input、submit_form；纯信息卡可为空。'
      ),
    formXml: z
      .string()
      .trim()
      .min(1)
      .max(8000)
      .optional()
      .describe(
        '可选表单 XML。根节点为 <form>，子节点为 <field>；仅当 actions 包含 submit_form 时使用。'
      ),
    formPreset: formPresetSchema
      .optional()
      .describe('内置表单预设，适合低成本模型直接使用；与 formXml 二选一。'),
    timeoutMs: z
      .number()
      .int()
      .min(1000)
      .max(30 * 60 * 1000)
      .optional()
      .describe(
        '最长显示时间，毫秒；到时自动消失。blocking=false 且省略时默认 20000；blocking=true 且省略时永久显示。'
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

const userActionCardsSchema = z.object({
  cards: z.array(userActionCardSchema).min(1).max(6).describe('一次展示的一组用户动作卡片。'),
})

type ShowUserActionCardsInput = z.infer<typeof userActionCardsSchema>

const guidedUserActionCardSchema = z
  .object({
    id: z.string().trim().min(1).max(120).optional().describe('稳定去重 id。'),
    title: z.string().trim().min(1).max(80).describe('卡片标题。'),
    description: z.string().trim().min(1).max(240).describe('卡片描述，保持一两句。'),
    tone: cardToneSchema.describe('卡片语义色。'),
    icon: cardIconSchema.describe(
      '卡片左侧通用图标，只能是 info、warning、success、danger、plugin、tool、workspace、memory。不要把 action 图标 confirm/reject 填到这里。'
    ),
    blocking: z.boolean().describe('是否阻塞当前执行等待用户点击；任务继续依赖该操作时传 true。'),
    actions: z
      .array(cardActionSchema)
      .min(0)
      .max(4)
      .default([])
      .describe(
        '右侧动作按钮列表。action.kind 只能是 enable_prompt_features、acknowledge、reject、submit_input、submit_form。'
      ),
    formPreset: formPresetSchema
      .optional()
      .describe('内置表单预设；需要表单时配合 submit_form action。'),
    timeoutMs: z
      .number()
      .int()
      .min(1000)
      .max(30 * 60 * 1000)
      .optional()
      .describe('最长显示时间，毫秒；blocking=false 且省略时默认 20000。'),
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

const guidedUserActionCardsSchema = z.object({
  cards: z.array(guidedUserActionCardSchema).min(1).max(6),
})

type GuidedShowUserActionCardsInput = z.infer<typeof guidedUserActionCardsSchema>

const presetUserActionCardSchema = z
  .object({
    id: z.string().trim().min(1).max(120).optional(),
    kind: presetCardKindSchema.describe('预制卡片类型。'),
    title: z.string().trim().min(1).max(80),
    description: z.string().trim().min(1).max(240),
    blocking: z.boolean().describe('是否等待用户操作后继续。'),
    formPreset: formPresetSchema.optional().describe('kind=form 时使用的内置表单。'),
    promptFeatures: z.array(promptFeatureSchema).min(1).max(10).optional(),
    timeoutMs: z
      .number()
      .int()
      .min(1000)
      .max(30 * 60 * 1000)
      .optional()
      .describe('最长显示时间，毫秒；blocking=false 且省略时默认 20000。'),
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

const presetUserActionCardsSchema = z.object({
  cards: z.array(presetUserActionCardSchema).min(1).max(6),
})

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

function buildUserActionCards(input: ShowUserActionCardsInput): BuildUserActionCardsResult {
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
      timeoutMs: card.timeoutMs ?? (card.blocking ? undefined : DefaultNonBlockingCardTimeoutMs),
      createdAt,
    })
  }

  return { ok: true, cards }
}

function buildConfirmationMessage(cards: UserActionCard[]): string {
  return cards
    .map((card, index) =>
      [`${index + 1}. ${card.title}`, card.description].filter((part) => !part.isBlank).join('\n')
    )
    .join('\n\n')
}

function normalizeResultValues(value: unknown): Record<string, UserActionFormValue> | undefined {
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

function readActionCardResults(message: Nullable<string>): UserActionCardResult[] {
  if (!message) {
    return []
  }

  try {
    const parsed = JSON.parse(message) as { userActionCardResults?: unknown }
    return isArray(parsed.userActionCardResults)
      ? parsed.userActionCardResults.flatMap((item): UserActionCardResult[] => {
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
                  message: isString(record.message) ? record.message : undefined,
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

function enablePromptFeatureActions(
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
    return ctx.codingSession.getEnabledPromptFeatures?.() ?? []
  }

  const categories = getToolCategoriesForPromptFeatures(features)
  if (!categories.isEmpty) {
    ctx.codingSession.enableToolCategories(categories, '用户确认动作卡组')
  }

  return ctx.codingSession.enablePromptFeatures?.(features, '用户确认动作卡组') ?? []
}

function normalizePresetCardTone(
  kind: PresetShowUserActionCardsInput['cards'][number]['kind']
): ShowUserActionCardsInput['cards'][number]['tone'] {
  if (kind === 'plugin') return 'warning'
  if (kind === 'confirm') return 'info'
  return 'info'
}

function normalizePresetCardIcon(
  kind: PresetShowUserActionCardsInput['cards'][number]['kind']
): ShowUserActionCardsInput['cards'][number]['icon'] {
  if (kind === 'plugin') return 'plugin'
  if (kind === 'form') return 'tool'
  return 'info'
}

function normalizePresetUserActionCards(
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

function normalizeGuidedUserActionCards(
  input: GuidedShowUserActionCardsInput
): ShowUserActionCardsInput {
  return { cards: input.cards }
}

const showUserActionCardsDescription =
  '展示一组通用用户动作卡片。每张卡有标题、描述、语义色、图标、actions、blocking 和可选 timeoutMs；非阻塞卡未传 timeoutMs 时默认 20 秒后自动消失。' +
  '明确枚举：tone=info|warning|success|danger；card.icon=info|warning|success|danger|plugin|tool|workspace|memory；action.kind=enable_prompt_features|acknowledge|reject|submit_input|submit_form；action.icon=confirm|plugin|open|send|reject|input|tool|workspace|memory。' +
  '需要收集结构化需求时，可传 formPreset 或 formXml，并配合 submit_form action 渲染表单。' +
  `formPreset 可选：${UserActionFormPresetIds.join('、')}。` +
  '表单 XML 规则：<form layout="stack|grid" submitLabel="提交"><field id="goal" type="textarea" label="目标" required="true" /></form>；' +
  'field type 支持 text、textarea、number、select、radio、checkbox、checkboxes，选项型字段用子节点 <option value="..." label="..." />。' +
  '只要组内存在 blocking 卡，本工具会等待所有 blocking 卡片完成、拒绝或超时后再返回；非阻塞组会直接展示并继续。'

const showUserActionCards: VelaTool<ShowUserActionCardsInput> = {
  description: showUserActionCardsDescription,
  schema: userActionCardsSchema,
  surfaces: {
    preset: {
      description: toolDescription({
        categoryId: 'general',
        description:
          '用预制形态展示用户动作卡片。kind=plugin 开插件卡，kind=form 用 formPreset 发需求表，kind=confirm 发确认卡；适合低成本模型。',
      }),
      schema: presetUserActionCardsSchema,
      normalize: normalizePresetUserActionCards,
    },
    guided: {
      description: toolDescription({
        categoryId: 'general',
        description:
          '展示结构化用户动作卡片组，支持常用按钮、插件开启和内置 formPreset 表单；action.kind 只能用 enable_prompt_features、acknowledge、reject、submit_input、submit_form。不暴露自定义 XML，需要 raw XML 时先切换到 expert。',
      }),
      schema: guidedUserActionCardsSchema,
      normalize: normalizeGuidedUserActionCards,
    },
    expert: {
      description: showUserActionCardsDescription,
      schema: userActionCardsSchema,
    },
  },
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const buildResult = buildUserActionCards(input)
    if (!buildResult.ok) {
      return {
        shown: false,
        blocking: false,
        error: buildResult.error,
        reason: buildResult.reason,
        details: buildResult.details,
        message:
          '表单配置解析失败；请修正 formPreset 或 formXml 后重新调用 show_user_action_cards。',
      }
    }

    const userActionCards = buildResult.cards
    const blockingCards = userActionCards.filter((card) => card.blocking)

    if (!blockingCards.isEmpty) {
      if (!ctx.execution) {
        throw new AppError(
          'EXECUTION_CONTEXT_MISSING',
          'show_user_action_cards blocking=true 需要可暂停的 execution 上下文。'
        )
      }

      const decision = await ctx.execution.awaitConfirmationDecision(
        buildConfirmationMessage(userActionCards),
        ctx.abortSignal,
        {
          requireManualApproval: true,
          userActionCards,
        }
      )
      const userActionCardResults = readActionCardResults(decision.message)

      if (!decision.approved) {
        return {
          shown: true,
          blocking: true,
          approved: false,
          userActionCardResults,
          message: '用户动作卡片组未全部批准；当前执行继续处理拒绝/超时结果。',
        }
      }
      const enabledPromptFeatures = enablePromptFeatureActions(
        userActionCards,
        userActionCardResults,
        ctx
      )

      return {
        shown: true,
        blocking: true,
        approved: true,
        enabledPromptFeatures,
        userActionCardResults,
        message: '用户已完成阻塞式动作卡片组；当前执行已恢复。',
      }
    }

    return {
      shown: true,
      blocking: false,
      userActionCards,
      message: '已展示非阻塞式用户动作卡片组；模型可以继续根据任务需要推进。',
    }
  },
}

export { showUserActionCards }
