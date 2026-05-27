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
import { DefaultNonBlockingCardTimeoutMs, actionIconSchema, actionInputSchema, buildCardForm, buildConfirmationMessage, buildUserActionCards, cardActionSchema, cardIconSchema, cardToneSchema, enablePromptFeatureActions, formPresetSchema, guidedUserActionCardSchema, guidedUserActionCardsSchema, normalizeGuidedUserActionCards, normalizePresetCardIcon, normalizePresetCardTone, normalizePresetUserActionCards, normalizeResultValues, presetCardKindSchema, presetUserActionCardSchema, presetUserActionCardsSchema, promptFeatureSchema, readActionCardResults, showUserActionCardsDescription, userActionCardSchema, userActionCardsSchema } from './UserActionCard'
import type { BuildCardFormResult, BuildUserActionCardsError, BuildUserActionCardsResult, GuidedShowUserActionCardsInput, PresetShowUserActionCardsInput, ShowUserActionCardsInput } from './UserActionCard'

const showUserActionCards: VelaTool<ShowUserActionCardsInput> = {
  description: showUserActionCardsDescription,
  schema: userActionCardsSchema,
  surfaces: {
    preset: {
      description: toolDescription({
        categoryId: 'general',
        description: '用预制形态展示用户动作卡片。',
        suitable: ['低成本模型需要快速生成插件、表单、确认或信息卡。'],
        forbidden: ['不要用于自定义表单 XML。'],
        usage: ['传 cards；按 kind 补 formPreset 或 promptFeatures。'],
        examples: ['开启插件卡：preset({ cards: [{ kind: "plugin", title: "开启浏览器", description: "...", blocking: true, promptFeatures: ["browser"] }] })。'],
        notes: ['复杂卡片使用 guided 或 expert。'],
      }),
      schema: presetUserActionCardsSchema,
      normalize: normalizePresetUserActionCards,
    },
    guided: {
      description: toolDescription({
        categoryId: 'general',
        description: '展示结构化用户动作卡片组。',
        suitable: ['需要常用按钮、插件开启或内置 formPreset 表单。'],
        forbidden: ['不要传自定义 XML；需要 raw XML 时切到 expert。'],
        usage: ['传 cards；action.kind 使用支持的五类动作。'],
        examples: ['表单卡：guided({ cards: [{ title: "补充需求", description: "...", blocking: true, formPreset: "project_brief", actions: [...] }] })。'],
        notes: ['支持 enable_prompt_features、acknowledge、reject、submit_input、submit_form。'],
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
const userActionCardTools = {
  show_user_action_cards: showUserActionCards,
}

export { userActionCardTools }
