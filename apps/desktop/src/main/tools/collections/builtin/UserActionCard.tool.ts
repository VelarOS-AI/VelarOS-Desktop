








import { z } from 'zod'

import { renderParameterDescription } from '../../ToolDescription'
import { defineVelaTool } from '../../ToolTypes'

import type { ShowUserActionCardsInput } from './UserActionCard'

const parameterDescriptionText = (text: string): string =>
  renderParameterDescription({ description: text })
import { isArray, isEmpty, isPresent, toOptional, trimmedStringOrEmpty } from '@velaros-ai/core'

import { ActionCardGuideModules, getActionCardGuide } from './ActionCardGuide'
import { buildConfirmationMessage, buildUserActionCards, enablePromptFeatureActions, guidedUserActionCardsSchema, hasBlockingUserActionCard, normalizeGuidedUserActionCards, normalizePresetUserActionCards, presetUserActionCardsSchema, readActionCardResults, userActionCardsSchema } from './UserActionCard'

// ─── action_card_read_me：按需加载 show_user_action_cards 的完整用法（省常驻 token） ───
const actionCardReadMeSchema = z.object({
  modules: z
    .array(z.enum(ActionCardGuideModules))
    .min(1)
    .max(3)
    .describe(
      parameterDescriptionText(
        '要加载的说明模块：basics（卡片字段/动作/tone/timeout）、form（表单字段类型与校验）、surfaces（preset/guided/expert 形态）。'
      )
    ),
})

type ActionCardReadMeInput = z.infer<typeof actionCardReadMeSchema>

const actionCardReadMe = defineVelaTool<ActionCardReadMeInput>({
  name: 'action_card_read_me',
  role: 'inspect',
  category: 'general',
  summary: '读取 show_user_action_cards 的完整用法（字段/表单/形态）。',
  suitable: ['首次展示复杂卡或自定义表单前加载。'],
  forbidden: ['不要告诉用户这个准备步骤。'],
  usage: ['传需要的 modules。'],
  examples: [{ modules: ['form'] }],
  notes: ['纯读取、无副作用。'],
  schema: actionCardReadMeSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async ({ modules }) => ({ modules, content: getActionCardGuide(modules) }),
})

const showUserActionCards = defineVelaTool<ShowUserActionCardsInput>({
  name: 'show_user_action_cards',
  role: 'control',
  category: 'general',
  summary: '展示用户动作卡片：确认、开启插件、收集表单输入或展示可选操作。',
  suitable: ['请求确认、开启插件、收集输入或展示可选操作。'],
  forbidden: ['无决策价值不调用；纯选项拍板用 ask_user。'],
  protocol: ['首次展示较复杂的卡/自定义表单前，先调用 action_card_read_me 获取完整用法。'],
  usage: ['传 cards；每张卡设 blocking 和 actions；表单传 form 或 formPreset + submit_form。'],
  examples: [{ cards: [{ title: '确认', description: '继续吗？', tone: 'warning', blocking: true, actions: [{ kind: 'acknowledge', label: '批准' }, { kind: 'reject', label: '拒绝' }] }] }],
  notes: ['blocking 卡会等待用户；细节见 action_card_read_me。'],
  schema: userActionCardsSchema,
  surfaces: {
    preset: {
      role: 'control',
      summary: '预制形态：低成本模型按 kind 快速生成插件/表单/确认/信息卡。',
      suitable: ['低成本模型快速生成插件/表单/确认/信息卡。'],
      forbidden: ['自定义表单用 expert。'],
      usage: ['按 kind 补 formPreset 或 promptFeatures。细节见 action_card_read_me。'],
      examples: [{ cards: [{ kind: 'plugin', title: '开启插件', description: '需要 office 插件', blocking: true, promptFeatures: ['office'] }] }],
      notes: ['细节见 action_card_read_me。'],
      schema: presetUserActionCardsSchema,
      normalize: normalizePresetUserActionCards,
    },
    guided: {
      role: 'control',
      summary: '结构化卡片组：常用按钮、插件开启或内置 formPreset 表单。',
      suitable: ['需要常用按钮/插件开启/内置 formPreset 表单。'],
      forbidden: ['自定义表单切到 expert。'],
      usage: ['action.kind 用五类之一。细节见 action_card_read_me。'],
      examples: [{ cards: [{ title: '补充需求', description: '补充背景', blocking: true, formPreset: 'general_requirements', actions: [{ kind: 'submit_form', label: '提交' }] }] }],
      notes: ['细节见 action_card_read_me。'],
      schema: guidedUserActionCardsSchema,
      normalize: normalizeGuidedUserActionCards,
    },
    expert: {
      role: 'control',
      summary: '完整结构：自定义 form、精细 action 配置。',
      suitable: ['需要自定义表单或精细 action 配置。'],
      forbidden: ['纯无交互通知不要用。'],
      usage: ['每张卡设 blocking 和 actions。细节见 action_card_read_me。'],
      examples: [{ cards: [{ title: '确认', description: '继续吗？', tone: 'warning', blocking: true, actions: [{ kind: 'acknowledge', label: '批准' }, { kind: 'reject', label: '拒绝' }] }] }],
      notes: ['细节见 action_card_read_me。'],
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
          '表单配置解析失败；请修正 formPreset 或 form 后重新调用 show_user_action_cards。',
      }

    const userActionCards = buildResult.cards
    const blockingCards = userActionCards.filter((card) => card.blocking)

    if (!isEmpty(blockingCards)) {
      const decision = await ctx.approval.awaitConfirmationDecision(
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
// ─── ask_user：专门的"提问卡" ────────────────────────────────────────────────
// 与通用灵活的 show_user_action_cards 分工：ask_user 只做"给用户几道带选项的问题让其拍板"，
// 输入形状对齐"多问题+每题若干互斥/多选选项"，内部复用现成卡片渲染+阻塞+结果读取。
const askUserQuestionSchema = z.object({
  question: z.string().trim().min(1).max(300).describe(parameterDescriptionText('要问用户的问题。')),
  header: z
    .string()
    .trim()
    .min(1)
    .max(40)
    .optional()
    .describe(parameterDescriptionText('问题的短标签（卡片标题）；省略用"问题 N"。')),
  multiSelect: z
    .boolean()
    .optional()
    .default(false)
    .describe(parameterDescriptionText('是否允许多选；默认单选。')),
  options: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(120).describe(parameterDescriptionText('选项文案。')),
        description: z
          .string()
          .trim()
          .min(1)
          .max(240)
          .optional()
          .describe(parameterDescriptionText('该选项的一句 trade-off / 说明。')),
        recommended: z
          .boolean()
          .optional()
          .describe(
            parameterDescriptionText(
              '标记为你（模型）推荐的选项，渲染时显示"推荐"，帮用户在拿不准时有默认倾向。每题最多标一个。'
            )
          ),
      })
    )
    .min(2)
    .max(6)
    .describe(parameterDescriptionText('2~6 个互斥选项；每项最好配一句 trade-off。')),
})

const askUserSchema = z.object({
  questions: z
    .array(askUserQuestionSchema)
    .min(1)
    .max(4)
    .describe(parameterDescriptionText('1~4 道问题，每题带若干选项。')),
})

type AskUserInput = z.infer<typeof askUserSchema>

// 多道问题合成"一张"提问卡：form 用 wizard 形态，前端按问题分页做左右切换的轮播，
// 全部填完后统一提交（一次 submit_form 决策）。这样后端阻塞/结果读取逻辑完全复用单卡路径。
function buildAskUserCards(input: AskUserInput): ShowUserActionCardsInput {
  const multiple = input.questions.length > 1
  return {
    cards: [
      {
        id: 'ask_user',
        title: multiple
          ? `${input.questions.length} 个问题需要你拍板`
          : input.questions[0]!.header?.trim() || '需要你拍板',
        description: '在选项间选择，或在下面自由输入你的答案。',
        tone: 'info' as const,
        blocking: true,
        form: {
          layout: 'stack' as const,
          presentation: 'wizard' as const,
          fields: input.questions.flatMap((q, index) => [
            {
              id: `q${index}`,
              type: q.multiSelect ? 'checkboxes' : 'radio',
              label: q.question,
              // 不设 required：用户可以选一个选项，也可以走下面的自由输入自定义回答。
              options: q.options.map((option) => ({
                value: option.label,
                label: option.label,
                description: toOptional(option.description),
                ...(option.recommended ? { recommended: true } : {}),
              })),
            },
            {
              id: `q${index}_other`,
              type: 'text' as const,
              label: '其他（自由输入，可选）',
              placeholder: '不在以上选项里？直接写你的答案…',
            },
          ]),
        },
        actions: [{ kind: 'submit_form' as const, label: '提交' }],
      },
    ],
  } as ShowUserActionCardsInput
}

const askUser = defineVelaTool<AskUserInput>({
  name: 'ask_user',
  role: 'control',
  category: 'general',
  summary: '在真正的决策分叉处，给用户几道带选项的问题让其拍板（提问卡）。',
  suitable: [
    '出现 ≥2 个都成立的方案、关键需求不明、破坏性/不可逆取舍时，把选项摆出来让用户选，而不是正文里埋选项或瞎猜。',
  ],
  forbidden: [
    '不要用它问能自行判断的琐碎细节（会打断用户）；不要当通知刷屏；插件开启/表单收集/纯确认用 show_user_action_cards。',
  ],
  protocol: ['每题给 2~5 个互斥选项、每项一句 trade-off；用户选完按返回的 answers 推进。'],
  usage: ['传 questions；每题 question + options(label + 可选 description)；需要多选传 multiSelect。'],
  examples: [
    {
      questions: [
        {
          question: '这个模块用哪种缓存策略？',
          header: '缓存策略',
          options: [
            { label: '内存 LRU', description: '最快，但重启即丢、不跨进程' },
            { label: 'Redis', description: '持久且跨进程，但引入外部依赖' },
          ],
        },
      ],
    },
  ],
  notes: ['阻塞式：等用户作答或取消后返回；answers 按问题顺序给出用户所选。'],
  schema: askUserSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async (input, ctx) => {
    const built = buildUserActionCards(buildAskUserCards(input))
    if (!built.ok) return {
        asked: false,
        error: built.error,
        reason: built.reason,
        message: '提问卡构造失败；请检查 questions/options 是否合法后重试。',
      }

    const userActionCards = built.cards
    const decision = await ctx.approval.awaitConfirmationDecision(
      buildConfirmationMessage(userActionCards),
      ctx.abortSignal,
      { requireManualApproval: true, userActionCards }
    )
    // 现在是一张 wizard 卡：所有 q{i}/q{i}_other 都在这张卡的 values 里。
    const cardResult = readActionCardResults(decision.message).find(
      (result) => result.cardId === 'ask_user'
    )
    const values = cardResult?.values ?? {}
    const answers = input.questions.map((q, index) => {
      const raw = values[`q${index}`]
      const selected = isArray(raw) ? raw.map(String) : !isPresent(raw) ? [] : [String(raw)]
      const otherRaw = values[`q${index}_other`]
      const freeText = trimmedStringOrEmpty(otherRaw)
      return {
        question: q.question,
        header: q.header,
        selected,
        freeText: toOptional(freeText),
        submitted: !!cardResult?.approved,
      }
    })

    return {
      asked: true,
      approved: decision.approved,
      answers,
      message: decision.approved
        ? '用户已作答；按 answers 里的选择继续推进。'
        : '用户未作答或取消了提问卡；不要按未确认的假设推进。',
    }
  },
})

const userActionCardTools = {
  show_user_action_cards: showUserActionCards,
  ask_user: askUser,
  action_card_read_me: actionCardReadMe,
}

export { userActionCardTools }
