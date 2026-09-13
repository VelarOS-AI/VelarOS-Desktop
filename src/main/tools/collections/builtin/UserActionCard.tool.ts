import { createManualApprovalOptions } from '@velaros-ai/agent/tool-contract'
import { z } from 'zod'

import { renderParameterDescription } from '../../ToolDescription'
import { defineVelaTool } from '../../ToolTypes'

import type { ShowUserActionCardsInput } from './UserActionCard'

const parameterDescriptionText = (text: string): string =>
  renderParameterDescription({ description: text })
import {
  isArray,
  isEmpty,
  isPresent,
  optionalWhen,
  toOptional,
  trimmedStringOrEmpty,
} from '@velaros-ai/core'

import { ActionCardGuideModules, getActionCardGuide } from './ActionCardGuide'
import {
  buildConfirmationMessage,
  buildUserActionCards,
  enablePromptFeatureActions,
  guidedUserActionCardsSchema,
  hasBlockingUserActionCard,
  getUnavailablePromptFeatureActions,
  normalizePresetUserActionCards,
  presetUserActionCardsSchema,
  readActionCardResults,
  readConfirmationRejectionMessage,
  userActionCardsSchema,
} from './UserActionCard'

// ─── interaction:read_me：按需加载动作卡完整用法（省常驻 token） ───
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
  name: 'interaction:read_me',
  role: 'inspect',
  category: 'interaction',
  summary: '读取 interaction:show_action_cards 的完整用法（字段/表单/形态）。',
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
  name: 'interaction:show_action_cards',
  role: 'control',
  category: 'interaction',
  summary: '在会话正文展示用户动作卡片：确认、开启插件、收集表单输入或展示可选操作。',
  suitable: ['请求确认、开启插件、收集输入或展示可选操作。'],
  forbidden: ['无决策价值不调用；纯选项拍板用 interaction:ask_user。'],
  protocol: ['首次展示较复杂的卡/自定义表单前，先调用 interaction:read_me 获取完整用法。'],
  usage: ['传 cards；每张卡设 blocking 和 actions；表单传 form 或 formPreset + submit_form。'],
  examples: [
    {
      cards: [
        {
          title: '确认',
          description: '继续吗？',
          tone: 'warning',
          blocking: true,
          actions: [
            { kind: 'acknowledge', label: '批准' },
            { kind: 'reject', label: '拒绝' },
          ],
        },
      ],
    },
  ],
  notes: ['展示位置固定为会话正文；blocking 卡会等待用户；细节见 interaction:read_me。'],
  schema: userActionCardsSchema,
  surfaces: {
    preset: {
      role: 'control',
      summary: '预制形态：低成本模型按 kind 快速生成插件/表单/确认/信息卡。',
      suitable: ['低成本模型快速生成插件/表单/确认/信息卡。'],
      forbidden: ['自定义表单用 expert。'],
      usage: ['按 kind 补 formPreset 或 promptFeatures。细节见 interaction:read_me。'],
      examples: [
        {
          cards: [
            {
              kind: 'plugin',
              title: '开启插件',
              description: '需要 office 插件',
              blocking: true,
              promptFeatures: ['office'],
            },
          ],
        },
      ],
      notes: ['细节见 interaction:read_me。'],
      schema: presetUserActionCardsSchema,
      normalize: normalizePresetUserActionCards,
    },
    guided: {
      role: 'control',
      summary: '结构化卡片组：常用按钮、插件开启或内置 formPreset 表单。',
      suitable: ['需要常用按钮/插件开启/内置 formPreset 表单。'],
      forbidden: ['自定义表单切到 expert。'],
      usage: ['action.kind 用五类之一。细节见 interaction:read_me。'],
      examples: [
        {
          cards: [
            {
              title: '补充需求',
              description: '补充背景',
              blocking: true,
              formPreset: 'general_requirements',
              actions: [{ kind: 'submit_form', label: '提交' }],
            },
          ],
        },
      ],
      notes: ['细节见 interaction:read_me。'],
      // 无 normalize：guided 面与 base 面同形（都是 `{ cards }`），缺省即透传（expert 面同理）。
      schema: guidedUserActionCardsSchema,
    },
    expert: {
      role: 'control',
      summary: '完整结构：自定义 form、精细 action 配置。',
      suitable: ['需要自定义表单或精细 action 配置。'],
      forbidden: ['纯无交互通知不要用。'],
      usage: ['每张卡设 blocking 和 actions。细节见 interaction:read_me。'],
      examples: [
        {
          cards: [
            {
              title: '确认',
              description: '继续吗？',
              tone: 'warning',
              blocking: true,
              actions: [
                { kind: 'acknowledge', label: '批准' },
                { kind: 'reject', label: '拒绝' },
              ],
            },
          ],
        },
      ],
      notes: ['细节见 interaction:read_me。'],
      schema: userActionCardsSchema,
    },
  },
  permissions: [],
  isConcurrencySafe: (input) => !hasBlockingUserActionCard(input),
  execute: async (input, ctx) => {
    const buildResult = buildUserActionCards(input)
    if (!buildResult.ok)
      return {
        shown: false,
        blocking: false,
        error: buildResult.error,
        reason: buildResult.reason,
        details: buildResult.details,
        message:
          '表单配置解析失败；请修正 formPreset 或 form 后重新调用 interaction:show_action_cards。',
      }

    const userActionCards = buildResult.cards
    const unavailablePromptFeatures = getUnavailablePromptFeatureActions(userActionCards, ctx)
    if (!isEmpty(unavailablePromptFeatures))
      return {
        shown: false,
        blocking: false,
        error: 'prompt_features_unavailable',
        unavailablePromptFeatures,
        message:
          '请求的插件能力当前不可用；对应 Mod 未启用，未展示卡片，也未修改会话能力。请先在 Mods 页面启用对应 Mod。',
      }

    const blockingCards = userActionCards.filter((card) => card.blocking)

    if (!isEmpty(blockingCards)) {
      const decision = await ctx.approval.awaitConfirmationDecision(
        buildConfirmationMessage(userActionCards),
        ctx.abortSignal,
        createManualApprovalOptions({
          userActionCards,
        })
      )
      const userActionCardResults = readActionCardResults(decision.message)
      // 拒绝理由与卡结果是**两块**内容：一条卡结果都没有时理由以裸字符串下发，只读卡结果就把
      // 它整条丢了（用户写的"先别动生产库"既不进模型也不进任何账）。解码单源在 UserActionCard。
      const rejectionReason = readConfirmationRejectionMessage(decision.message)

      if (!decision.approved)
        return {
          shown: true,
          blocking: true,
          approved: false,
          userActionCardResults,
          rejectionReason: toOptional(rejectionReason),
          message: rejectionReason
            ? `用户动作卡片组未全部批准；用户给出的理由：${rejectionReason}。按这条理由调整后再继续。`
            : '用户动作卡片组未全部批准；当前执行继续处理拒绝/超时结果。',
        }
      const enabledPromptFeatures = enablePromptFeatureActions(
        userActionCards,
        userActionCardResults,
        ctx
      )
      // 卡结果为空 = 一个按钮都没被点过（headless 代点不出这张卡的动作，或结果在收尾里丢了）。
      // 此时"批准"只说明执行被放行，卡上要收的东西（表单值 / 要开的能力）一样都没拿到——照旧
      // 回"用户已完成"会让模型拿着空手继续推进，真机上就这么把没开的插件当成开好了用。
      const cardActionsSettled = !isEmpty(userActionCardResults)

      return {
        shown: true,
        blocking: true,
        approved: true,
        /** 是否真的收到了卡片动作结果；与 `approved`（执行被放行）不是一回事。 */
        cardActionsSettled,
        enabledPromptFeatures,
        userActionCardResults,
        message: cardActionsSettled
          ? '用户已完成阻塞式动作卡片组；当前执行已恢复。'
          : '本次确认被放行，但没有收到任何卡片动作结果：卡上要收的输入没拿到、要开的能力也没有生效。不要按"用户已确认"推进，需要的话重新展示卡片或换一种方式确认。',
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
// ─── interaction:ask_user：专门的"提问卡" ────────────────────────────────────
// 与通用灵活的 interaction:show_action_cards 分工：本工具只做"给用户几道带选项的问题让其拍板"，
// 输入形状对齐"多问题+每题若干互斥/多选选项"，内部复用现成卡片渲染+阻塞+结果读取。
const askUserQuestionSchema = z.object({
  question: z
    .string()
    .trim()
    .min(1)
    .max(300)
    .describe(parameterDescriptionText('要问用户的问题。')),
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
    .superRefine((options, ctx) => {
      const seen = new Set<string>()
      for (const [index, option] of options.entries()) {
        const normalized = option.label.trim().toLocaleLowerCase()
        if (seen.has(normalized)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [index, 'label'],
            message: '同一道问题的选项文案必须互不重复。',
          })
        }
        seen.add(normalized)
      }
      if (options.filter((option) => option.recommended === true).length > 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: '同一道问题最多标记一个推荐选项。',
        })
      }
    })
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
                recommended: optionalWhen(option.recommended, true),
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
  name: 'interaction:ask_user',
  role: 'control',
  category: 'interaction',
  summary: '在真正的决策分叉处，给用户几道带选项的问题让其拍板（提问卡）。',
  suitable: [
    '出现 ≥2 个都成立的方案、关键需求不明、破坏性/不可逆取舍时，把选项摆出来让用户选，而不是正文里埋选项或瞎猜。',
  ],
  forbidden: [
    '不要用它问能自行判断的琐碎细节（会打断用户）；不要当通知刷屏；插件开启/表单收集/纯确认用 interaction:show_action_cards。',
  ],
  protocol: ['每题给 2~5 个互斥选项、每项一句 trade-off；用户选完按返回的 answers 推进。'],
  usage: [
    '传 questions；每题 question + options(label + 可选 description)；需要多选传 multiSelect。',
  ],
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
    if (!built.ok)
      return {
        asked: false,
        error: built.error,
        reason: built.reason,
        message: '提问卡构造失败；请检查 questions/options 是否合法后重试。',
      }

    const userActionCards = built.cards
    const decision = await ctx.approval.awaitConfirmationDecision(
      buildConfirmationMessage(userActionCards),
      ctx.abortSignal,
      createManualApprovalOptions({ userActionCards })
    )
    // 现在是一张 wizard 卡：所有 q{i}/q{i}_other 都在这张卡的 values 里。
    const cardResult = readActionCardResults(decision.message).find(
      (result) => result.cardId === 'ask_user'
    )
    const rejectionReason = readConfirmationRejectionMessage(decision.message)
    // 提问卡只有一条 submit_form 动作——它**要用户填的值**，谁也代不了点。所以"这次确认被放行"
    // 与"用户真的作答了"必须分开：headless 放行（或收尾态丢了结果）会给出 approved:true 却一个
    // 值都没有，照旧回"用户已作答"等于替用户编了一整组答案让模型当拍板结果用。
    const answered = isPresent(cardResult)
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
      /** 是否真的收到了作答；`approved` 只说明这次确认被放行，两者不是一回事。 */
      answered,
      approved: decision.approved,
      rejectionReason: toOptional(rejectionReason),
      answers,
      message: !decision.approved
        ? rejectionReason
          ? `用户拒绝了提问卡，理由：${rejectionReason}。按这条理由调整，不要按未确认的假设推进。`
          : '用户未作答或取消了提问卡；不要按未确认的假设推进。'
        : answered
          ? '用户已作答；按 answers 里的选择继续推进。'
          : '本次确认被放行，但没有收到任何作答：answers 里全是空值。不要把它当成用户的选择，重新提问或换一种方式确认。',
    }
  },
})

const userActionCardTools = {
  'interaction:show_action_cards': showUserActionCards,
  'interaction:ask_user': askUser,
  'interaction:read_me': actionCardReadMe,
}

export { askUserSchema, userActionCardTools }
