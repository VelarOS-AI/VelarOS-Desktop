import { z } from 'zod'

import {
  getToolCategoriesForPromptFeatures,
  PluginPromptFeatures,
} from '@shared/constants/promptFeatures'
import type { ChatPromptFeatureId, UserActionCard } from '@shared/types'

import type { ToolContext, VelaTool } from '../../ToolTypes'

const promptFeatureSchema = z.enum(
  PluginPromptFeatures as [ChatPromptFeatureId, ...ChatPromptFeatureId[]]
)
const cardToneSchema = z.enum(['info', 'warning', 'success', 'danger']).default('info')
const cardIconSchema = z
  .enum(['info', 'warning', 'plugin', 'tool', 'workspace', 'memory'])
  .default('info')
const actionIconSchema = z.enum(['confirm', 'plus', 'open', 'send']).default('confirm')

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
    icon: cardIconSchema.describe('卡片左侧通用图标。'),
    blocking: z
      .boolean()
      .describe(
        '是否阻塞当前执行等待用户点击。必须显式传 true 或 false：任务继续依赖该操作时传 true；只是提示或可选操作时传 false。'
      ),
    primaryAction: z
      .discriminatedUnion('kind', [
        z.object({
          kind: z.literal('enable_prompt_features'),
          label: z.string().trim().min(1).max(40).describe('按钮可访问标签。'),
          completedLabel: z.string().trim().min(1).max(40).optional(),
          icon: actionIconSchema.describe('按钮图标。'),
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
          icon: actionIconSchema.describe('按钮图标。'),
          completedDescription: z.string().trim().min(1).max(240).optional(),
          disableAfterClick: z.boolean().default(false).describe('点击成功后是否禁用按钮。'),
        }),
      ])
      .optional()
      .describe('右侧主操作；非阻塞信息卡可省略，阻塞卡必须提供。'),
  })
  .superRefine((value, ctx) => {
    if (value.blocking && !value.primaryAction) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['primaryAction'],
        message: 'blocking=true 时必须提供 primaryAction，否则用户无法继续执行。',
      })
    }
  })

type ShowUserActionCardInput = z.infer<typeof userActionCardSchema>

function buildUserActionCard(input: ShowUserActionCardInput): UserActionCard {
  const createdAt = Date.now()

  return {
    id: input.id?.trim() || `user-action-card:${createdAt}`,
    title: input.title,
    description: input.description,
    tone: input.tone,
    icon: input.icon,
    blocking: input.blocking,
    primaryAction: input.primaryAction,
    createdAt,
  }
}

function buildConfirmationMessage(card: UserActionCard): string {
  return [card.title, card.description].filter((part) => !part.isBlank).join('\n\n')
}

function enablePromptFeatureAction(card: UserActionCard, ctx: ToolContext): ChatPromptFeatureId[] {
  const action = card.primaryAction
  if (action?.kind !== 'enable_prompt_features') {
    return ctx.codingSession.getEnabledPromptFeatures?.() ?? []
  }

  const features = action.promptFeatures as ChatPromptFeatureId[]
  const categories = getToolCategoriesForPromptFeatures(features)
  if (!categories.isEmpty) {
    ctx.codingSession.enableToolCategories(categories, `用户确认动作卡：${card.title}`)
  }

  return ctx.codingSession.enablePromptFeatures?.(features, `用户确认动作卡：${card.title}`) ?? []
}

const showUserActionCard: VelaTool<ShowUserActionCardInput> = {
  description:
    '展示一张通用用户动作卡片。模型可通过参数构造卡片标题、描述、图标、语义色、右侧主操作，以及 blocking/non-blocking 行为。' +
    'blocking 没有默认值，必须显式传 true 或 false。任务必须等用户处理后才能继续时传 blocking=true；只是提示或可选操作时传 blocking=false。' +
    '需要用户先开启插件再继续时，用 primaryAction.kind=enable_prompt_features 且 blocking=true。',
  schema: userActionCardSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (input, ctx) => {
    const userActionCard = buildUserActionCard(input)

    if (userActionCard.blocking) {
      if (!ctx.execution) {
        throw new Error('show_user_action_card blocking=true 需要可暂停的 execution 上下文。')
      }

      const decision = await ctx.execution.awaitConfirmationDecision(
        buildConfirmationMessage(userActionCard),
        ctx.abortSignal,
        {
          requireManualApproval: true,
          userActionCard,
        }
      )
      if (!decision.approved) {
        return {
          shown: true,
          blocking: true,
          approved: false,
          message: decision.message || '用户未确认阻塞式动作卡片；当前执行继续处理拒绝结果。',
        }
      }
      const enabledPromptFeatures = enablePromptFeatureAction(userActionCard, ctx)

      return {
        shown: true,
        blocking: true,
        approved: true,
        enabledPromptFeatures,
        message:
          '用户已确认阻塞式动作卡片；当前执行已恢复，相关能力已在本次执行中启用。',
      }
    }

    return {
      shown: true,
      blocking: false,
      userActionCard,
      message: '已展示非阻塞式用户动作卡片；模型可以继续根据任务需要推进。',
    }
  },
}

export { showUserActionCard }
