








import { defineVelaTool } from '../../ToolTypes'

import type { ShowUserActionCardsInput } from './UserActionCard'
import { buildConfirmationMessage, buildUserActionCards, enablePromptFeatureActions, guidedUserActionCardsSchema, normalizeGuidedUserActionCards, normalizePresetUserActionCards, presetUserActionCardsSchema, readActionCardResults, userActionCardsSchema } from './UserActionCard'

function hasBlockingUserActionCard(input: ShowUserActionCardsInput): boolean {
  return input.cards.some((card) => card.blocking)
}

const showUserActionCards = defineVelaTool<ShowUserActionCardsInput>({
  name: 'show_user_action_cards',
  role: 'control',
  category: 'general',
  summary: '展示一组通用用户动作卡片。',
  suitable: ['需要请求用户确认、开启插件、收集输入或展示可选操作。'],
  forbidden: ['不要把它当作普通通知刷屏；没有用户决策价值时不要调用。'],
  protocol: ['需要表单时传 formPreset 或 formXml，并提供 submit_form action。'],
  usage: ['传 cards；每张卡显式设置 blocking 和 actions。'],
  examples: [
    {
      cards: [
        {
          title: '确认',
          description: '请确认是否继续。',
          tone: 'warning',
          blocking: true,
          actions: [{ kind: 'acknowledge', label: '确认' }],
        },
      ],
    },
  ],
  notes: ['存在 blocking 卡时会等待用户完成、拒绝或超时后返回。'],
  schema: userActionCardsSchema,
  surfaces: {
    preset: {
      role: 'control',
      summary: '用预制形态展示用户动作卡片。',
      suitable: ['低成本模型需要快速生成插件、表单、确认或信息卡。'],
      forbidden: ['不要用于自定义表单 XML。'],
      usage: ['传 cards；按 kind 补 formPreset 或 promptFeatures。'],
      examples: [{ cards: [{ kind: "plugin", title: "开启浏览器", description: "...", blocking: true, promptFeatures: ["browser"] }] }],
      notes: ['复杂卡片使用 guided 或 expert。'],
      schema: presetUserActionCardsSchema,
      normalize: normalizePresetUserActionCards,
    },
    guided: {
      role: 'control',
      summary: '展示结构化用户动作卡片组。',
      suitable: ['需要常用按钮、插件开启或内置 formPreset 表单。'],
      forbidden: ['不要传自定义 XML；需要 raw XML 时切到 expert。'],
      usage: ['传 cards；action.kind 使用支持的五类动作。'],
      examples: [
        {
          cards: [
            {
              title: '补充需求',
              description: '请补充项目背景。',
              blocking: true,
              formPreset: 'general_requirements',
              actions: [{ kind: 'submit_form', label: '提交' }],
            },
          ],
        },
      ],
      notes: ['支持 enable_prompt_features、acknowledge、reject、submit_input、submit_form。'],
      schema: guidedUserActionCardsSchema,
      normalize: normalizeGuidedUserActionCards,
    },
    expert: {
      role: 'control',
      summary: '展示完整结构的用户动作卡片组。',
      suitable: ['需要自定义表单 XML、完整 action 配置或精细卡片字段。'],
      forbidden: ['不要用它发送普通无交互通知。'],
      protocol: ['需要表单时传 formPreset 或 formXml，并提供 submit_form action。'],
      usage: ['传 cards；每张卡显式设置 blocking 和 actions。'],
      examples: [
        {
          cards: [
            {
              title: '确认',
              description: '请确认是否继续。',
              tone: 'warning',
              blocking: true,
              actions: [{ kind: 'acknowledge', label: '确认' }],
            },
          ],
        },
      ],
      notes: ['存在 blocking 卡时会等待用户完成、拒绝或超时后返回。'],
      schema: userActionCardsSchema,
    },
  },
  permissions: [],
  isConcurrencySafe: (input) => !hasBlockingUserActionCard(input),
  execute: async (input, ctx) => {
    const buildResult = buildUserActionCards(input)
    if (!buildResult.ok) return {
        shown: false,
        blocking: false,
        error: buildResult.error,
        reason: buildResult.reason,
        details: buildResult.details,
        message:
          '表单配置解析失败；请修正 formPreset 或 formXml 后重新调用 show_user_action_cards。',
      }

    const userActionCards = buildResult.cards
    const blockingCards = userActionCards.filter((card) => card.blocking)

    if (!blockingCards.isEmpty) {
      const execution = ctx.execution!

      const decision = await execution.awaitConfirmationDecision(
        buildConfirmationMessage(userActionCards),
        ctx.abortSignal,
        {
          requireManualApproval: true,
          userActionCards,
        }
      )
      const userActionCardResults = readActionCardResults(decision.message)

      if (!decision.approved) return {
          shown: true,
          blocking: true,
          approved: false,
          userActionCardResults,
          message: '用户动作卡片组未全部批准；当前执行继续处理拒绝/超时结果。',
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
})
const userActionCardTools = {
  show_user_action_cards: showUserActionCards,
}

export { userActionCardTools }
