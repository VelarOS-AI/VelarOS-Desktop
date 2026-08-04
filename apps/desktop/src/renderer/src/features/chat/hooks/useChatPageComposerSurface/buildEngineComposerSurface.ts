/**
 * 外部引擎会话的输入区投影：把引擎自报的能力声明摊成输入区的格子。
 *
 * ## 判决（本文件存在的全部理由）
 * 真机截图抓到引擎会话的输入区还在显示 Velar 自己的服务商与模型选择器、运行档
 * （「AirJelly / 均衡」）——外部引擎一个都不读，界面在让用户配一个执行体根本不看的东西。
 *
 * 修法**不许**是在输入区里按引擎 id 分派：那种写法每接一个引擎都要回头改输入区，
 * 而本轮已经在三处栽在「抄一份闭集，它不跟着注册表长」。所以：
 *  - **正面**（渲染哪些格、取值域是什么）一律查引擎自报的声明；
 *  - **反面**（Velar 专属控件在引擎会话里隐藏）在这里写**一次**，不要求每个引擎各列否决清单。
 *
 * ## 六条硬约束（每一条都是上一版实锤过的破口）
 *  1. **按 `kind` 分派，不按 `id` 分派**（见 {@link buildDeclaredControls} 的 switch）。
 *     上一版写的是 `if (control.id !== 'personality') return []`：两个引擎都声明了的审批档因此
 *     静默消失，此后任何新控件位也会无诊断地不渲染。现在 switch 带 never 收尾（加一种形态
 *     不实现即编译红），运行期收到未知 kind 则**可见地**落一格禁用占位 + 一条 warn，不静默丢。
 *  2. **显示的档必须等于真跑的档**（见 {@link resolveEngineComposerSelection}）。
 *     草稿里存的是「用户挑了什么」，可能留着上一个模型的推理档；生效值在这里按所选模型的取值域
 *     逐格钳制**一次**，渲染与发送共用同一份——两处各算一次必然分家。
 *  3. **显示文案由引擎声明单源，renderer 只取当前 locale 那一格**（见 {@link resolveEngineText}）。
 *     上一版把 main 的成品中文原样交给组件库（en-US 界面里混中文），而真正带语义的两格
 *     （目标模式的 label/hint）干脆没渲染，界面显示的是 Velar 那句语义相反的「持续推进直到
 *     目标完成」——引擎本轮收到的其实是「只读」。声明缺失时**不拿 Velar 文案顶替**：如实显示
 *     引擎给的，或者这一格不渲染。
 *  4. **「跟随引擎设置」是一个独立取值，且它是初始态**（第四轮 ②③，见
 *     {@link resolveControlValue}）。取值域里必须有它，而且用户一格都没碰时生效的就是它——
 *     否则「未选」只能借某个显式值表达，于是每一轮都把用户 `config.toml` 里的配置顶掉。
 *     **推论（第七轮 ①）**：取值域由引擎运行时上报的两格（模型 / 推理档）在类型上只收
 *     `engine-default` 初始态，因此 omit 一定有一档能显示；两个渲染器里那两条
 *     「omit 时退到一个真值」的兜底（`?? reference.value` / `?? reasoningEfforts[0].value`）
 *     已删除，别再加回来——它们正是「界面勾着一个值、本轮整格不发」。
 *  5. **「界面显示选中、引擎不读」是禁止状态**（第四轮 ④，见 {@link resolveInactiveControl}）。
 *     互斥关系由引擎**声明**（`inactiveWhen`），这里机械渲染成禁用 + 原因并整格不发；
 *     不许在这里写 `if (engineId === 'claude-code')`。
 *  6. **「还没问到」不许渲染成「问不到」**（第四轮 ⑥，见 {@link buildPendingModelRunSummary}）。
 *     两跳 IPC 的中间态是 `catalog.status === 'loading'`，与 `available: false` 是两个取值；
 *     状态分派走穷尽 switch，把「加载态被画成失败态」变成编译期不可能。
 *
 * ## 输入区侧零新组件
 * 三个既有格子够用：模型选择器（引擎自报目录）、推理档（协议注释原话「档位与显示文案都由
 * 适配器提供」）、声明式能力控件。新造组件只会多一套要维护的形态。
 */
import type { AppLocale } from '@velaros-ai/agent/protocol'
import { isEmpty, isPresent, isString, Log, optionalWhenLazy, toOptional } from '@velaros-ai/core'
import type {
  ChatComposerCapabilityControl,
  ChatComposerModelRunSummary,
  ChatComposerModelSelectorControl,
  ChatComposerReasoningControl,
  ChatInputGoalModeCopy,
} from '@velaros-ai/ui/conversation/composer'

import {
  AGENT_ENGINE_DEFAULT_CONTROL_VALUE,
  type AgentEngineComposerControlDeclaration,
  type AgentEngineComposerControlId,
  type AgentEngineComposerControlInactiveDeclaration,
  type AgentEngineComposerControlInitialValue,
  type AgentEngineComposerRuntimeDomainInitialValue,
  type AgentEngineId,
  type AgentEngineLocalizedText,
  type AgentEngineModelOption,
  type AgentEngineTurnOverrides,
} from '@velaros/ipc'

import type { ComposerEngineOverridesState } from '@hooks/chat/composer/useChatComposerDraftState'
import type {
  EngineComposerCapabilitiesReadyState,
  EngineComposerCapabilitiesState,
} from '@hooks/chat/composer/useEngineComposerCapabilities'
import { type MessageKey, translateMessage } from '@/i18n'

import type { ChatComposerCapabilities } from './buildChatPageComposerControl'

const log = Log.tag('EngineComposerSurface')

/**
 * 声明里的多语文案 → 当前界面语言那一格。
 *
 * 判决（第三轮终验的主线）：控件的**显示文案与语义说明由引擎声明单源**，渲染层只负责取一格。
 * 上一版 renderer 把 main 传来的成品中文原样交给组件库（en-US 界面里混中文），而两处真正带
 * 语义的声明（目标模式的 label/hint）干脆没渲染，显示的是 Velar 自己那句语义相反的文案。
 * 声明缺失时这里**不给 Velar 文案顶替**：要么如实显示引擎给的，要么那一格不渲染。
 */
function resolveEngineText(locale: AppLocale, text: AgentEngineLocalizedText): string {
  return text[locale]
}

/**
 * 引擎会话里 Velar 专属能力**全关**：一条判断写一次，新增引擎自动继承。
 *
 * 这一份同时是**首帧值**：会话的引擎绑定（folder 的 `executionBinding`）同步可得，而能力声明要
 * 两跳 IPC。上一版在声明到达前回落 `FullChatComposerCapabilities`，于是每次打开或切换引擎会话
 * 都先闪一帧完整的 Velar 输入区（AirJelly 模型选择器 + 运行档 + 思考深度 + 纯聊天 + 技能菜单）
 * ——正是用户点名「错得太离谱」的那个画面。判据：Velar 专属控件在引擎会话里的答案与声明无关
 * （一律隐藏），首帧就该关掉；只有引擎自报的那两格该等声明。
 */
const EngineSessionChatComposerCapabilities: ChatComposerCapabilities = {
  attachFiles: false,
  promptFeatures: false,
  skills: false,
  manualTests: false,
  // 目标模式由声明的 goalMode 决定（两家都有原生对应物：plan 档 / thread goal）。
  // 声明还没到时按 fail-closed 关着——宁可晚一帧出现，也不先给一个可能按了没反应的开关。
  goalMode: false,
  runProfile: false,
  thinkingDepth: false,
  pureChat: false,
  // Velar 辅助模型现编的起手 / 下一步建议：引擎会话里整块不出现（判据全文见能力位声明）。
  suggestions: false,
}

/**
 * 会话的引擎归属（输入区各处共用的一份事实）。
 *
 * `active` 同步可得且**先于**能力声明到达，两格因此刻意分开：可见性判断（Velar 控件关掉、
 * Velar 的方案模式不注入）只需要 `active`，不该等一次 IPC。
 */
export interface ChatComposerEngineSession {
  active: boolean
  capabilities: EngineComposerCapabilitiesState
}

/** 一格控件在「草稿」与「发送覆盖项」两侧的存取口。 */
interface EngineComposerOverrideAccessor {
  /** 草稿里存这一格的键（草稿存「用户挑了什么」）。 */
  draftKey: keyof ComposerEngineOverridesState
  /** 从生效覆盖项里读回这一格（渲染要显示的就是这个值）。 */
  read: (overrides: AgentEngineTurnOverrides) => LooseOptional<string>
  /**
   * 把钳制后的取值写进生效覆盖项。
   *
   * 入参是 `string` 而不是 `Nullable<string>`：**「不发」不走这条路**。omit 由
   * {@link resolveControlValue} 的判别联合表达，调用点根本不会进到 write——否则「传 null 表示
   * 不发」和「传值表示发」又挤回同一个入口，下一个轴照样会忘。
   */
  write: (overrides: AgentEngineTurnOverrides, value: string) => void
}

/**
 * 控件位 → 存取口。**Record 是全量的（不是 Partial）**。
 *
 * 这是本轮反复栽的那类破口的机械闸门：控件闭集加一位而这里没跟上就是**编译红**，
 * 而不是「界面渲染了这一格、发送时静默丢掉」。同时它把「按 id 写死的分支」收敛成一张表——
 * 渲染与解析两处都查它，不再各写一串 `if (control.id === …)`。
 * 审批档的 `write` 单独过一次校验：安全轴不接受来路不明的值。
 */
const EngineComposerOverrideAccessors: Record<
  AgentEngineComposerControlId,
  EngineComposerOverrideAccessor
> = {
  model: {
    draftKey: 'model',
    read: (overrides) => overrides.model,
    write: (overrides, value) => {
      overrides.model = value
    },
  },
  reasoning: {
    draftKey: 'reasoningEffort',
    read: (overrides) => overrides.reasoningEffort,
    write: (overrides, value) => {
      overrides.reasoningEffort = value
    },
  },
  approval: {
    draftKey: 'approvalProfile',
    read: (overrides) => overrides.approvalProfile,
    write: (overrides, value) => {
      overrides.approvalProfile = toApprovalProfile(value)
    },
  },
  personality: {
    draftKey: 'personality',
    read: (overrides) => overrides.personality,
    write: (overrides, value) => {
      overrides.personality = value
    },
  },
}

/**
 * 一格控件本轮**要不要发、发什么**。
 *
 * 判别联合而不是 `Nullable<string>`：`omit` 是一个有语义的答案（「跟随引擎自己的配置」），
 * 不是「没算出来」。两者同形就是本轮四条缺陷的共同根。
 */
type EngineComposerResolvedValue = { kind: 'omit' } | { kind: 'send'; value: string }

const OmitControlValue: EngineComposerResolvedValue = { kind: 'omit' }

/** 一格被声明为失效的控件在界面上要说什么、显示哪一档。 */
interface EngineComposerInactiveControl {
  /** 引擎给的失效原因（renderer 只渲染，不自己编一份）。 */
  reason: AgentEngineLocalizedText
  /**
   * 失效条件解除后会生效的那一档。
   *
   * 禁用着仍显示它，而不是让 select 空白——空白看着像控件坏了，而这一格其实只是本轮不生效。
   */
  displayValue: Nullable<string>
}

/**
 * 模型轴本轮的答案。
 *
 * 判决（第五轮 ⑥，这条判据的第七例）：上一版这一格只有一个 `activeModel`，解析器无条件把它写进
 * 覆盖项——于是「用户一格都没碰」被翻译成「显式选了 `models.find(isDefault) ?? models[0]`」。
 * claude 的 `ModelInfo` 没有任何缺省标记（方言只能全写 `isDefault: false`），所以用户在
 * Claude Code 里 `/model opus` 之后回 VelarOS 直接发，**每一轮都跑在 Velar 挑的型号上**。
 *
 * 修法与推理档/语气档同一处翻译（{@link resolveControlValue}）：`omit` = 本轮不发 `model`。
 * 「显示的型号 = 真跑的型号」这条不变量因此靠**显示「跟随引擎设置」那一档**保住，而不是靠
 * 「随便挑一个显示出来并发出去」——后者是拿一个假换另一个假。
 */
interface EngineComposerModelSelection {
  /** 本轮要不要发 `model`、发哪个（`omit` ⇔ 界面显示「跟随引擎设置」）。 */
  resolved: EngineComposerResolvedValue
  /**
   * 逐模型取值域（推理档的档位、语气的 `unsupportedControlIds`）的**参考模型**。
   *
   * 用户显式选了型号时它就是那一条；跟随引擎设置时退到目录自报的缺省
   * （`isDefault`，codex 的 `model/list` 真给这一格）、再退到第一条。
   *
   * 它**只决定取值域与可见性，从不被发出去**——`resolved` 才是本轮发什么。刻意保留它而不是
   * 「模型不确定 ⇒ 两格都不渲染」：目录已经问到了（那条 fail-closed 规则针对的是**问不到目录**），
   * 而推理档/语气本身的初始态同样是 omit，用户不主动挑就一个字段都不会发；真要精确到型号，
   * 把模型钉成显式那一档即可。
   */
  reference: LooseOptional<AgentEngineModelOption>
}

/**
 * 引擎会话本轮**真正生效**的输入区选择。
 *
 * 渲染读它、发送读它，因此「界面显示 ultra、请求发 ultra」是同一个事实，不可能分家。
 */
interface EngineComposerSelection {
  /** 模型轴（答案 + 取值域参考模型）；目录不可用时两格都缺席。 */
  model: EngineComposerModelSelection
  /**
   * 逐格钳制后的覆盖项（不含 `goalMode`：那是逐条消息的档，由发送侧合上）。
   *
   * 钳制规则：取值不在所选模型/声明的取值域内 → 回落到该处声明的初始态；控件在所选模型上
   * 不支持、或被声明为本轮失效 → 整格缺席（不发一个引擎读不到的字段）。
   */
  overrides: AgentEngineTurnOverrides
  /** 本轮被声明为失效的控件位（界面禁用 + 说明原因；覆盖项里整格缺席）。 */
  inactiveControls: Partial<Record<AgentEngineComposerControlId, EngineComposerInactiveControl>>
}

interface EngineComposerSurfaceInput {
  /**
   * 会话绑定的引擎 id（**声明身份，同步可得**）。
   *
   * 声明还没到（甚至启用门关着）时它也在，因此摘要按钮总能说出「这条会话归谁」而不是回落到
   * 组件库那句做不到的「选择模型 / 自动」。刻意不在这里放一张 `id → 显示名` 的本地映射：
   * 那正是「抄一份闭集，它不跟着注册表长」，新增引擎会在这一行悄悄显示成另一个引擎的名字
   * （与 `EngineReadinessCard` 的同款判据一致）。
   */
  engineId: AgentEngineId
  state: EngineComposerCapabilitiesState
  draftOverrides: ComposerEngineOverridesState
  /**
   * 本轮目标模式开着没有。
   *
   * 进入解析器是因为它决定**别的格子还生不生效**（`inactiveWhen: 'goal-mode'`）：
   * 渲染与发送必须按同一个 goalMode 算，否则又是「界面禁着、请求照发」。
   */
  goalMode: boolean
  /** 界面语言：声明里的多语文案按它取一格（main 不往 renderer 塞成品单语文案）。 */
  locale: AppLocale
  disabled: boolean
  onOverrideChange: (id: keyof ComposerEngineOverridesState, value: string) => void
}

/** 渲染期内部形状：入参 + 已到达的声明 + 已解析出的本轮生效选择。 */
interface EngineComposerRenderInput extends EngineComposerSurfaceInput {
  ready: EngineComposerCapabilitiesReadyState
  selection: EngineComposerSelection
}

export interface EngineComposerSurface {
  capabilities: ChatComposerCapabilities
  modelSelector: LooseOptional<ChatComposerModelSelectorControl>
  /**
   * 摘要按钮两格的文案。**引擎会话恒给**（不是「目录问不到时才给」）。
   *
   * 两条理由：目录问不到时组件库回落的「选择模型 / 自动」是一句做不到的承诺（点开是空菜单）；
   * 目录问到了的时候，两个轴的「跟随引擎设置」在组件库里会各画一遍（第六轮 ③ 的真机形态），
   * 只有由这里一次算完才能表达「这两个轴现在说的是同一件事」。判据全文见
   * {@link buildSelectedModelRunSummary}。
   */
  modelRunSummary: ChatComposerModelRunSummary
  reasoning: LooseOptional<ChatComposerReasoningControl>
  /**
   * 目标模式开关的文案（引擎自报的原生档：claude 的 plan / codex 的 thread goal，两家本轮都只读）。
   *
   * 声明没到就缺席，输入区此时按能力位把开关关着——**不拿 Velar 的「目标模式：持续推进直到完成」
   * 顶替**，那句话与引擎真跑的「本轮只读」语义正好相反。
   */
  goalModeCopy: LooseOptional<ChatInputGoalModeCopy>
  capabilityControls: ChatComposerCapabilityControl[]
}

/**
 * 草稿 + 目录 + 声明的初始态 → 模型轴本轮的答案。
 *
 * 与推理档/语气档共用 {@link resolveControlValue}：这是「未选」在整个文件里唯一被翻译的地方，
 * 模型轴此前绕过了它（第五轮 ⑥）。声明里没有模型格、或目录还没到 / 问不到时两格都缺席，
 * 模型与推理档整格不渲染（既有判决，不回落本地型号表）。
 */
function resolveModelSelection(
  models: readonly AgentEngineModelOption[],
  draftValue: Nullable<string>,
  control: LooseOptional<Extract<AgentEngineComposerControlDeclaration, { kind: 'model-catalog' }>>
): EngineComposerModelSelection {
  if (!control || isEmpty(models)) return { resolved: OmitControlValue, reference: undefined }
  const resolved = resolveControlValue(
    draftValue,
    models.map((model) => model.value),
    control.initial
  )
  const explicit =
    resolved.kind === 'send' ? models.find((model) => model.value === resolved.value) : undefined
  return {
    resolved,
    reference: explicit ?? models.find((model) => model.isDefault) ?? models[0],
  }
}

/** 声明里的模型格（至多一格；没有就是这个引擎不给模型选择器）。 */
function findModelCatalogControl(
  controls: readonly AgentEngineComposerControlDeclaration[]
): LooseOptional<Extract<AgentEngineComposerControlDeclaration, { kind: 'model-catalog' }>> {
  return controls.find((control) => control.kind === 'model-catalog')
}

/** 已到达的声明里的模型目录（还在问 / 问不到都当空目录：两格控件整格不渲染）。 */
function readCatalogModels(
  ready: EngineComposerCapabilitiesReadyState
): readonly AgentEngineModelOption[] {
  if (ready.catalog.status !== 'resolved') return []
  return ready.catalog.catalog.available ? ready.catalog.catalog.models : []
}

/**
 * 闭集档在当前所选模型上是否该渲染 / 该发送。
 *
 * 两条判断都由**声明**驱动，不写 `id === 'personality'`：
 *  - `modelScoped: false` 的格子是 Velar 自己的轴（审批档），与模型无关，恒放行；
 *  - `modelScoped: true` 的格子逐模型（codex 的 personality），**问不到模型目录就整格不渲染**
 *    ——不知道会跑哪个模型却渲染一个可能被静默忽略的档，与「界面显示已选、引擎没读」同罪。
 */
function isChoiceControlSupported(
  active: LooseOptional<AgentEngineModelOption>,
  control: Extract<AgentEngineComposerControlDeclaration, { kind: 'choice' }>
): boolean {
  if (!control.modelScoped) return true
  if (!active) return false
  return !active.unsupportedControlIds.includes(control.id)
}

/**
 * 声明的初始态 → 本轮取值。这是「未选」唯一被翻译的地方。
 *
 * `engine-default` → omit（整格不发，引擎读自己的配置）；`explicit` → 发那个显式值。
 * 判别联合 + 这一处唯一映射 = 新增一个轴不可能「忘了区分未选与显式值」。
 */
function resolveInitialValue(
  initial: AgentEngineComposerControlInitialValue
): EngineComposerResolvedValue {
  switch (initial.kind) {
    case 'engine-default':
      return OmitControlValue
    case 'explicit':
      return { kind: 'send', value: initial.value }
    default: {
      const unknownInitial: never = initial
      log.warn('未知的控件初始态形态，本轮整格不发', { initial: unknownInitial })
      return OmitControlValue
    }
  }
}

/**
 * 草稿取值 + 声明的取值域 → 本轮取值。
 *
 * 三条路，顺序固定：显式选了「跟随引擎设置」（`AGENT_ENGINE_DEFAULT_CONTROL_VALUE`）→ `omit`；
 * 草稿值在取值域内 → 发它；其余（一格没碰 / 草稿值已不在域内，如换模型后旧档失效）→
 * 回落**声明的初始态**。
 *
 * ## 「跟随引擎设置」为什么必须是一个独立取值（两轮各实锤一次）
 *  - `claude` 的 `ModelInfo` 没有逐模型缺省档，方言如实写 `defaultReasoningEffort: null`，
 *    而更早的解析器回落 `efforts[0]`——实测就是 `'low'`，于是每一轮 `Claude Code` 都跑在最低推理档
 *    （`SDK` 文档明写缺省是 `'high'`）；
 *  - `codex` 的 `model/list` **有** `defaultReasoningEffort`（实测 `low/medium/high`），上一版拿它当
 *    「草稿为空」时的回落值发出去，于是 `turn/start` 每轮带 `effort:'medium'`，把本机
 *    `~/.codex/config.toml` 的 `model_reasoning_effort = "xhigh"` 静默顶掉，滑杆还高亮 medium。
 *
 * 同一个病：**「用户一格都没碰」被翻译成「显式选了某个值」**。取值带 `velar:` 前缀是因为两家协议里
 * 这些档都是「引擎自报的非空字符串」，前缀不会与之相撞；它也**不跨 IPC**——这里回 `omit` 值，
 * 覆盖项里永远不会出现它。
 */
function resolveControlValue(
  draftValue: Nullable<string>,
  domain: readonly string[],
  initial: AgentEngineComposerControlInitialValue
): EngineComposerResolvedValue {
  if (draftValue === AGENT_ENGINE_DEFAULT_CONTROL_VALUE) return OmitControlValue
  if (isPresent(draftValue) && domain.includes(draftValue))
    return { kind: 'send', value: draftValue }
  const fallback = resolveInitialValue(initial)
  // 初始态是显式值时它必须落在取值域里；不在就整格不发，绝不硬塞一个引擎不认的值。
  if (fallback.kind === 'send' && !domain.includes(fallback.value)) return OmitControlValue
  return fallback
}

/**
 * 这一格本轮是否被声明为失效。
 *
 * 判决（第四轮 ④）：claude 的审批档在目标模式下到不了 SDK（`permissionMode` 只有一格），
 * codex 的照常生效。**互斥关系是引擎自己的事实，因此由引擎声明**，这里只做机械匹配——
 * 一旦在这里写 `if (engineId === 'claude-code')`，下一个引擎的同类互斥就会被静默漏掉。
 */
function resolveInactiveControl(
  inactiveWhen: Nullable<AgentEngineComposerControlInactiveDeclaration>,
  goalMode: boolean
): Nullable<AgentEngineComposerControlInactiveDeclaration> {
  if (!inactiveWhen) return null
  switch (inactiveWhen.when) {
    case 'goal-mode':
      return goalMode ? inactiveWhen : null
    default: {
      // 编译期穷尽：失效条件闭集加一种而这里没接线即编译红（不退化成「声明了却一直有效」）。
      const unknownCondition: never = inactiveWhen.when
      log.warn('未知的控件失效条件，本轮按一直有效处理', { when: unknownCondition })
      return null
    }
  }
}

/**
 * 草稿选择 + 引擎目录 → 本轮生效选择。**纯函数，渲染与发送的唯一权威源。**
 *
 * 为什么不在「换模型」那一下把失效取值从草稿里清掉：清掉就丢了用户偏好（切回旧模型时得重挑），
 * 而钳制既保住粘滞又保证显示等于生效。真正致命的是**只写 model 那一格**——旧模型的 ultra 会
 * 继续发给不认它的新模型，同时滑杆因为 `findIndex` 落空回落到第一档显示「低」。
 *
 * 有两个调用点（渲染装配、发送装配），它们**必须传同一组入参**：已到达的声明 + 草稿覆盖项原样 +
 * 同一个 goalMode。同一个纯函数 + 同一组入参 = 同一个答案，所以不构成第二份真相；但任何一侧提前
 * 加工入参（挑字段、先做一次回落、用 draft.goalMode 顶替本次发送的 goalMode）就会立刻退化成
 * 上一版那种「界面一套、请求一套」。
 */
export function resolveEngineComposerSelection(
  ready: EngineComposerCapabilitiesReadyState,
  draftOverrides: ComposerEngineOverridesState,
  goalMode: boolean
): EngineComposerSelection {
  const models = readCatalogModels(ready)
  // 模型轴先算：推理档的取值域与语气的可用性都挂在「参考模型」上，循环里再算就会拿到半份事实。
  const model = resolveModelSelection(
    models,
    draftOverrides.model,
    findModelCatalogControl(ready.capabilities.controls)
  )
  const activeModel = model.reference
  const overrides: AgentEngineTurnOverrides = {}
  const inactiveControls: EngineComposerSelection['inactiveControls'] = {}

  for (const control of ready.capabilities.controls) {
    const accessor = EngineComposerOverrideAccessors[control.id]
    const draftValue = draftOverrides[accessor.draftKey]

    switch (control.kind) {
      case 'model-catalog': {
        // 只有「用户挑了某个型号」才发；跟随引擎设置时整格缺席（第五轮 ⑥）。
        // 草稿里留着的已下架型号在 resolveControlValue 里就已经落回初始态，到不了这里。
        if (model.resolved.kind === 'send') accessor.write(overrides, model.resolved.value)
        break
      }
      case 'reasoning-tier': {
        const efforts = activeModel?.reasoningEfforts ?? []
        if (isEmpty(efforts)) break
        const resolved = resolveControlValue(
          draftValue,
          efforts.map((effort) => effort.value),
          control.initial
        )
        if (resolved.kind === 'send') accessor.write(overrides, resolved.value)
        break
      }
      case 'choice': {
        if (!isChoiceControlSupported(activeModel, control)) break
        const domain = control.options.map((option) => option.value)
        const resolved = resolveControlValue(draftValue, domain, control.initial)
        const inactive = resolveInactiveControl(control.inactiveWhen, goalMode)
        if (inactive) {
          // 失效 = 引擎本轮不读它 → 覆盖项整格缺席，界面禁用并说明原因。
          // 显示值仍给出「条件解除后会生效的那一档」，避免一个空白的 select 看着像坏了。
          inactiveControls[control.id] = {
            reason: inactive.reason,
            displayValue: resolved.kind === 'send' ? resolved.value : null,
          }
          break
        }
        if (resolved.kind === 'send') accessor.write(overrides, resolved.value)
        break
      }
      default: {
        // `never` 赋值是编译期穷举咬合：kind 闭集加一种而这里忘了接线 → 当场红，
        // 不退化成「界面渲染了这一格但发送时整格丢掉」。
        const unknownKind: never = control
        log.debug('未知输入区控件形态，本轮不产生覆盖项', { control: unknownKind })
        break
      }
    }
  }

  return { model, overrides, inactiveControls }
}

/** 审批档取值域就是沙箱轴两档；任何别的字符串一律不带（安全轴不接受来路不明的值）。 */
function toApprovalProfile(value: string): AgentEngineTurnOverrides['approvalProfile'] {
  return value === 'default' || value === 'unattended' ? value : undefined
}

/**
 * 「跟随引擎设置」那一档。**取值域运行时上报的轴恒有它**，所以这里返回的是非可选值。
 *
 * 刻意由 `initial` 派生而不是让 descriptor 往 `options` 里也写一份：同一档两处定义必漂，
 * 而「这个轴有没有引擎侧配置可 follow」本来就是 `initial` 在回答的问题。
 *
 * 非可选是第七轮 ① 的落点：模型格与推理档格的 `initial` 已在类型上收窄成 `engine-default`
 * （判据见 `AgentEngineComposerRuntimeDomainInitialValue`），于是「omit 有没有一档能显示」
 * 不再是运行期的疑问——两个渲染器因此都不需要（也不许）在 omit 时另找一个真值顶上。
 */
function runtimeDomainDefaultOption(
  input: EngineComposerSurfaceInput,
  initial: AgentEngineComposerRuntimeDomainInitialValue
): { value: string; label: string; description: string } {
  // 类型收窄只在**编译期**成立：这份 `initial` 来自 IPC 载荷，而载荷的另一端可能是
  // 旧版本的 main、或将来某个 mod 提供的描述符。真拿到 `explicit`（它没有 label/description
  // 两格）时，直接解引用会让 `resolveEngineText` 读 `undefined['zh-CN']` 而**炸掉整个渲染**。
  // 同文件另外三处对同一份载荷都是「编译期穷尽 + 运行期可见降级」（`const unknown: never`），
  // 这里也照办：失败方向必须是降级，不是崩。
  if (initial.kind !== 'engine-default') {
    const unknownInitialKind: never = initial.kind
    return {
      value: AGENT_ENGINE_DEFAULT_CONTROL_VALUE,
      label: String(unknownInitialKind),
      description: '',
    }
  }
  return {
    value: AGENT_ENGINE_DEFAULT_CONTROL_VALUE,
    label: resolveEngineText(input.locale, initial.label),
    description: resolveEngineText(input.locale, initial.description),
  }
}

/**
 * 闭集档的「跟随引擎设置」那一档；`explicit` 初始态（审批档 = 安全轴）没有这一档。
 *
 * 闭集轴的取值域与初始值写在同一份声明里、同批审，所以这里允许 `explicit`：它落不到域外。
 */
function engineDefaultOption(
  input: EngineComposerSurfaceInput,
  initial: AgentEngineComposerControlInitialValue
): LooseOptional<{ value: string; label: string; description: string }> {
  if (initial.kind !== 'engine-default') return undefined
  return runtimeDomainDefaultOption(input, initial)
}

/**
 * 模型选择器。取值域 = 引擎目录 + **一格「跟随引擎设置」**（第五轮 ⑥）。
 *
 * 那一格不需要组件库改动：`providers[].models` 本来就是宿主给的数据，合成条目与真型号同形，
 * 选中它时 `getSelectedModelLabel` 照样能在清单里找到它的显示名，摘要按钮因此显示
 * 「Codex / 跟随 Codex 设置」——「显示的 = 真跑的」这条不变量在两种取值上都成立：
 * 显示型号 ⇒ 本轮发那个型号；显示「跟随引擎设置」⇒ 本轮整格不发，引擎读自己的配置。
 *
 * **不收「参考模型」**（第七轮 ①）：上一版拿它当 omit 时的显示值兜底，那正是本轮删掉的谎。
 * 参考模型只决定别的格子的取值域，与这一格显示什么无关，因此连参数都不传——想加回来先看
 * 下面那段判决注释。
 */
function buildModelSelector(
  input: EngineComposerRenderInput,
  control: Extract<AgentEngineComposerControlDeclaration, { kind: 'model-catalog' }>,
  models: readonly AgentEngineModelOption[]
): ChatComposerModelSelectorControl {
  const engineDefault = runtimeDomainDefaultOption(input, control.initial)
  const selected = input.selection.model.resolved
  // 覆盖项缺席 ⇔ 显示「跟随引擎设置」，与推理档滑杆同一条全函数映射。**这是一条全函数**：
  // 上一版在这里写过 `?? reference.value`——`reference` 是「逐模型取值域的参考模型」，它按定义
  // 从不被发出去（见 EngineComposerModelSelection.reference），拿它当显示值就是
  // 「菜单里勾着一条真型号、本轮却整格不发 model」。那条兜底现在既无必要（初始态在类型上恒是
  // `engine-default`，omit 一定有一档能显示）也不许再加回来。
  const value = selected.kind === 'send' ? selected.value : engineDefault.value
  return {
    label: resolveEngineText(input.locale, control.label),
    // 段头旁的说明气泡：声明里那句「由引擎自己上报的可选模型」此前全链零消费，用户无从判断这份
    // 目录是谁给的（Velar 的 provider 目录长得一模一样）。
    hint: resolveEngineText(input.locale, control.hint),
    // 目录身份用引擎名而不是 API Provider id——协议注释明写这一格「仅用于界面目录的身份；
    // 不要求它是已注册的 API Provider」，正是为这种「模型来自外部执行体」的场景留的。
    provider: input.ready.capabilities.engineId,
    model: value,
    providers: [
      {
        value: input.ready.capabilities.engineId,
        label: input.ready.capabilities.engineName,
        defaultModel: value,
        models: [
          {
            value: engineDefault.value,
            label: engineDefault.label,
            description: engineDefault.description,
          },
          ...models.map((model) => ({
            value: model.value,
            label: model.label,
            description: toOptional(model.description),
          })),
        ],
      },
    ],
    disabled: input.disabled,
    onChange: (_provider, model) => input.onOverrideChange('model', model),
  }
}

function buildReasoningControl(
  input: EngineComposerRenderInput,
  control: Extract<AgentEngineComposerControlDeclaration, { kind: 'reasoning-tier' }>,
  active: AgentEngineModelOption
): LooseOptional<ChatComposerReasoningControl> {
  // 所选模型没有推理档轴 = 这一格整格不渲染。塞一份通用档位只会让界面显示「已选 high」
  // 而引擎那边把它忽略掉。
  if (isEmpty(active.reasoningEfforts)) return undefined
  const engineDefault = runtimeDomainDefaultOption(input, control.initial)
  // 覆盖项缺席 ⇔ 本轮不发推理档 ⇔ 显示「跟随引擎设置」。这是一个**全函数映射**，所以显示值仍然
  // 只有一个权威源（共享的选择解析），不是第二份真相。上一版在覆盖项缺席时整格 return undefined，
  // 于是「没有逐模型缺省档」的引擎（claude）连滑杆都看不到。
  //
  // 与模型格同批删掉的还有 `?? active.reasoningEfforts[0].value`（第七轮 ①）：那是同一条病的同构
  // 残留——滑杆高亮最低档、本轮却一个 `effort` 都不发。初始态在类型上恒是 `engine-default`，
  // omit 一定有一档能显示，兜底没有存在的余地。
  const value = input.selection.overrides.reasoningEffort ?? engineDefault.value
  return {
    label: resolveEngineText(input.locale, control.label),
    hint: resolveEngineText(input.locale, control.hint),
    // 生效值来自共享的选择解析（已按本模型取值域钳制），因此滑杆高亮的档就是本轮真发的档。
    value,
    options: [
      {
        value: engineDefault.value,
        label: engineDefault.label,
        // 模型自报的 `defaultReasoningEffort` 只剩这一个用途：**展示提示**。
        // 它绝不再成为发出去的值（那是第四轮 ② 的缺陷本体），但告诉用户「不选的话这个模型
        // 通常跑哪档」是真话，也让「跟随引擎设置」不至于像一个信息量为零的空档。
        description: isPresent(active.defaultReasoningEffort)
          ? `${engineDefault.description}${translateMessage(
              input.locale,
              'chat.engineReasoningModelDefaultHint',
              { tier: active.defaultReasoningEffort }
            )}`
          : engineDefault.description,
      },
      ...active.reasoningEfforts.map((effort) => ({
        value: effort.value,
        label: effort.label,
        description: toOptional(effort.description),
      })),
    ],
    disabled: input.disabled,
    onChange: (next) => input.onOverrideChange('reasoningEffort', next),
  }
}

/**
 * 闭集档 → 声明式 `capabilityControls`。
 *
 * 放进模型菜单（`placement: 'model-menu'`）而不是工具条：它们与模型/推理档同属「这一轮怎么跑」，
 * 分散到两个入口只会让用户找不到。
 */
function buildChoiceControl(
  input: EngineComposerRenderInput,
  control: Extract<AgentEngineComposerControlDeclaration, { kind: 'choice' }>
): LooseOptional<ChatComposerCapabilityControl> {
  if (isEmpty(control.options)) return undefined
  const accessor = EngineComposerOverrideAccessors[control.id]
  const engineDefault = engineDefaultOption(input, control.initial)
  const inactive = input.selection.inactiveControls[control.id]
  // 显示的就是本轮真发的那一份（已钳制）——不回读草稿。覆盖项缺席 ⇔ 显示「跟随引擎设置」，
  // 与推理档滑杆同一条全函数映射。失效时显示「条件解除后会生效的那一档」。
  const value = inactive
    ? inactive.displayValue ?? engineDefault?.value
    : accessor.read(input.selection.overrides) ?? engineDefault?.value
  return {
    id: `engine:${control.id}`,
    kind: 'choice',
    placement: 'model-menu',
    label: resolveEngineText(input.locale, control.label),
    // 失效时正文换成引擎给的原因（组件库把当前选中项的 description 提到 title 上，所以失效态
    // 同时把逐项正文摘掉，让用户看到的是「为什么这一格现在没用」而不是某一档的说明）。
    description: inactive
      ? resolveEngineText(input.locale, inactive.reason)
      : resolveEngineText(input.locale, control.hint),
    disabled: input.disabled || isPresent(inactive),
    value: value ?? '',
    choices: [
      ...(engineDefault
        ? [
            {
              id: engineDefault.value,
              label: engineDefault.label,
              description: inactive ? undefined : engineDefault.description,
            },
          ]
        : []),
      ...control.options.map((option) => ({
        id: option.value,
        label: resolveEngineText(input.locale, option.label),
        description:
          inactive || !option.description
            ? undefined
            : resolveEngineText(input.locale, option.description),
      })),
    ],
    onChange: (next) => {
      if (isString(next)) input.onOverrideChange(accessor.draftKey, next)
    },
  }
}

/**
 * 未知渲染形态的可见占位。
 *
 * 判据：静默 `return []` 就是上一版那条破口——声明里有、界面上没有、链路上没有任何日志。
 * 这里给一格禁用控件 + 一条 warn，让「引擎声明了一个本版本还不会画的控件」当场看得见。
 */
function buildUnsupportedControlPlaceholder(
  input: EngineComposerRenderInput,
  control: AgentEngineComposerControlDeclaration
): ChatComposerCapabilityControl {
  log.warn('引擎声明了本版本尚未实现的输入区控件形态，已落禁用占位', {
    engineId: input.ready.capabilities.engineId,
    controlId: control.id,
    kind: control.kind,
  })
  return {
    id: `engine:${control.id}`,
    kind: 'toggle',
    placement: 'model-menu',
    label: resolveEngineText(input.locale, control.label),
    description: translateMessage(input.locale, 'chat.engineControlUnsupported'),
    disabled: true,
    value: false,
    onChange: () => undefined,
  }
}

/** 目录诊断行的公共外壳（三种状态只差 label / description 两格）。 */
function buildModelCatalogStatusRow(
  label: string,
  description?: string
): ChatComposerCapabilityControl {
  return {
    id: 'engine:model-catalog-status',
    kind: 'toggle',
    placement: 'model-menu',
    label,
    description,
    disabled: true,
    value: false,
    onChange: () => undefined,
  }
}

/**
 * 模型目录**还在问 / 问不到 / 这一跳本地失败**时的可见诊断行。
 *
 * 判据三条：
 *  - `AgentEngineModelCatalog.reason`（未登录 / CLI 起不来 / 协议不给）此前全链零消费——两格按判决
 *    整格不渲染，界面上却没有任何一处说过为什么；
 *  - 「还在问」与「问不到」是两句不同的话（第四轮 ⑥）。claude 的目录探测要 spawn 一次 CLI，
 *    那几秒里上一版断言「模型目录不可用」，几秒后自己变正常——用户看到的是一次假故障；
 *  - **「引擎说目录不可用」与「这一跳根本没到引擎」也是两句不同的话**（第七轮 ②）。前者的正文是
 *    引擎自己写的多语 `reason`，如实转述；后者引擎一个字都没说过，正文因此走 renderer 自己的键
 *    ——上一版在那里把 main 的成品中文 `AppError.message` 包成「多语」顶上，en-US 界面于是在
 *    模型菜单里读到一行中文。
 * 不回落本地型号表这条不变。
 *
 * 三态走穷尽 switch（`never` 收尾）：目录状态加一种而这里没接线即编译红。
 */
function buildModelCatalogNotice(
  input: EngineComposerRenderInput,
  catalog: EngineComposerCapabilitiesReadyState['catalog']
): LooseOptional<ChatComposerCapabilityControl> {
  switch (catalog.status) {
    case 'loading':
      return buildModelCatalogStatusRow(
        translateMessage(input.locale, 'chat.engineModelCatalogLoading')
      )
    case 'failed':
      return buildModelCatalogStatusRow(
        translateMessage(input.locale, 'chat.engineModelCatalogUnavailable'),
        translateMessage(input.locale, 'chat.engineModelCatalogRequestFailed')
      )
    case 'resolved': {
      if (catalog.catalog.available) return undefined
      const reason = catalog.catalog.reason
      return buildModelCatalogStatusRow(
        translateMessage(input.locale, 'chat.engineModelCatalogUnavailable'),
        optionalWhenLazy(isPresent(reason), () => resolveEngineText(input.locale, reason!))
      )
    }
    default: {
      const unknownStatus: never = catalog
      log.warn('未知的模型目录状态，按不可用渲染', { catalog: unknownStatus })
      return buildModelCatalogStatusRow(
        translateMessage(input.locale, 'chat.engineModelCatalogUnavailable')
      )
    }
  }
}

interface DeclaredControls {
  modelSelector: LooseOptional<ChatComposerModelSelectorControl>
  reasoning: LooseOptional<ChatComposerReasoningControl>
  capabilityControls: ChatComposerCapabilityControl[]
}

/** 按声明的 `kind` 分派到三个既有格子。**这里不许出现按 id 或按 engineId 的分支。** */
function buildDeclaredControls(input: EngineComposerRenderInput): DeclaredControls {
  const models = readCatalogModels(input.ready)
  // 逐模型取值域的参考模型（不是「本轮真发的型号」，判据见 EngineComposerModelSelection.reference）。
  const active = input.selection.model.reference
  const result: DeclaredControls = {
    modelSelector: undefined,
    reasoning: undefined,
    capabilityControls: [],
  }

  for (const control of input.ready.capabilities.controls) {
    switch (control.kind) {
      case 'model-catalog': {
        // `active` 仍是这一格该不该渲染的判据（它存在 ⇔ 目录里有型号），但**不进渲染器**：
        // 模型格显示什么只由「本轮解析出的取值」与声明的「跟随引擎设置」那一档决定。
        if (active) result.modelSelector = buildModelSelector(input, control, models)
        else {
          // 声明了模型格却还没问到 / 问不到目录：整格不渲染的同时把当前状态说出来。
          const notice = buildModelCatalogNotice(input, input.ready.catalog)
          if (notice) result.capabilityControls.push(notice)
        }
        break
      }
      case 'reasoning-tier': {
        if (active) result.reasoning = buildReasoningControl(input, control, active)
        break
      }
      case 'choice': {
        if (!isChoiceControlSupported(active, control)) break
        const choice = buildChoiceControl(input, control)
        if (choice) result.capabilityControls.push(choice)
        break
      }
      default: {
        // 编译期穷尽：`kind` 加一种而这里没实现即编译红。运行期（IPC 送来未知字符串）走占位。
        const exhaustive: never = control
        result.capabilityControls.push(buildUnsupportedControlPlaceholder(input, exhaustive))
        break
      }
    }
  }

  return result
}

/**
 * 目标模式开关的文案：**引擎声明单源**，声明没有这一格就缺席（开关此时也不渲染）。
 *
 * 这里刻意不给任何回落：拿 Velar 的「目标模式：模型会持续推进，直到目标完成」去顶替，正是第三轮
 * 终验抓到的那条主线缺陷——两个引擎收到的都是「本轮只读」。
 *
 * 导出是给**发送前询问卡**用的（`useChatPageComposerDraftQueueSubmission` → `useGoalModePreflight`）：
 * 开关和询问卡说的必须是同一句话，两处各拼一份就又是两份真相。
 */
export function buildEngineGoalModeCopy(
  state: EngineComposerCapabilitiesState,
  locale: AppLocale
): LooseOptional<ChatInputGoalModeCopy> {
  if (state.status !== 'ready') return undefined
  const declaration = state.capabilities.goalMode
  if (!declaration) return undefined
  return {
    label: resolveEngineText(locale, declaration.label),
    hint: resolveEngineText(locale, declaration.hint),
  }
}

/**
 * 摘要按钮文案：模型目录**还没到 / 问不到**那一档。
 *
 * 副标题按**能力状态**分派并以 `never` 收尾（第四轮 ⑥ 的机械闸门）：
 * 「还在问」「问不到」「门关着」是三句不同的话，上一版只有「不可用」一句，于是两跳之间的加载态
 * 被断言成失败态。加一种状态而这里没接线就是编译红。
 */
function buildPendingModelRunSummary(
  input: EngineComposerSurfaceInput
): ChatComposerModelRunSummary {
  const state = input.state
  // 引擎名要等声明；声明没到就退到 engineId（判据见 `EngineComposerSurfaceInput.engineId`）。
  const primaryLabel =
    state.status === 'ready' ? state.capabilities.engineName : input.engineId
  const secondaryKey = ((): MessageKey => {
    switch (state.status) {
      case 'idle':
        return 'chat.engineComposerGateClosed'
      case 'loading':
        return 'chat.engineComposerCapabilitiesLoading'
      case 'unavailable':
        return 'chat.engineComposerCapabilitiesUnavailable'
      case 'ready':
        return state.catalog.status === 'loading'
          ? 'chat.engineModelCatalogLoading'
          : 'chat.engineModelCatalogUnavailable'
      default: {
        const unknownStatus: never = state
        log.warn('未知的引擎能力状态，摘要按钮按不可用渲染', { state: unknownStatus })
        return 'chat.engineComposerCapabilitiesUnavailable'
      }
    }
  })()
  return {
    primaryLabel,
    secondaryLabel: translateMessage(input.locale, secondaryKey),
  }
}

/**
 * 摘要按钮文案：目录已经到了那一档 —— **两格由这里一次算完**（第六轮 ③）。
 *
 * ## 病灶
 * 第五轮 ⑥ 给模型轴补上「跟随引擎设置」之后，两个轴的初始态都是它，而 codex 两处声明的文案
 * 逐字相同。组件库两格各自回落：模型格拼成 `Codex / 跟随 Codex 设置`、运行档格再画一遍
 * 「跟随 Codex 设置」——真机截图里同一句话紧挨着出现两次。
 *
 * ## 判决
 * **主标签只在模型轴被显式选过时才带型号**；没选就只有执行体名。于是「跟随……」这句话在整颗
 * 按钮上只出现一次，落在它真正该待的那一格（运行档轴）。四种组合各自可读：
 *
 * | 模型轴 | 推理档轴 | 按钮 |
 * | --- | --- | --- |
 * | 跟随 | 跟随 | `Codex` + 「跟随 Codex 设置」 |
 * | 显式 | 跟随 | `Codex / gpt-5.5` + 「跟随 Codex 设置」 |
 * | 跟随 | 显式 | `Codex` + 「high」 |
 * | 显式 | 显式 | `Codex / gpt-5.5` + 「high」 |
 *
 * ## 取舍（说清楚，别当它不存在）
 * 「模型轴处于跟随态」在按钮上是靠**执行体名后面没有型号**表达的，不是一句话。这不是把一个轴
 * 藏起来——两种状态在按钮上可分辨，菜单里两段（模型 / 推理力度）各自把选中项写得清清楚楚，
 * 悬停 title 仍是两格拼起来的完整句。**否决**过的另外两条路：
 *  - 给两个轴各写一句不同的「跟随」文案（`跟随 Codex 的模型设置` / `跟随 Codex 的推理档设置`）
 *    ——更长、把刚修好的截断问题重新拉近，而且概念上仍然说了两遍「跟随 Codex」；
 *  - 在副标题里把两个轴拼成一串（`跟随 Codex 设置 · high`）——顺序即语义，读者无从知道哪半句
 *    对应哪个轴。
 */
function buildSelectedModelRunSummary(
  input: EngineComposerRenderInput,
  modelSelector: ChatComposerModelSelectorControl,
  reasoning: LooseOptional<ChatComposerReasoningControl>
): ChatComposerModelRunSummary {
  const engineName = input.ready.capabilities.engineName
  const models =
    modelSelector.providers.find((provider) => provider.value === modelSelector.provider)
      ?.models ?? []
  const labelOf = (value: string): LooseOptional<string> =>
    models.find((model) => model.value === value)?.label
  const selected = input.selection.model.resolved
  const modelLabel =
    selected.kind === 'send' ? labelOf(selected.value) ?? selected.value : undefined
  // 运行档那一格说的是「本轮跑哪个推理档」。推理档轴不存在（所选模型没有档位）时，它退回去说
  // 模型轴的跟随态——因为那时主标签的「只有执行体名」是按钮上唯一还没被解释的事。两个轴都显式
  // 且没有推理档轴时无话可说，整格缺席（组件库据此不渲染）。
  const runLabel = reasoning
    ? reasoning.options.find((option) => option.value === reasoning.value)?.label
    : selected.kind === 'omit'
      ? labelOf(AGENT_ENGINE_DEFAULT_CONTROL_VALUE)
      : undefined
  return {
    primaryLabel: modelLabel ? `${engineName} / ${modelLabel}` : engineName,
    secondaryLabel: toOptional(runLabel),
  }
}

export function buildEngineComposerSurface(
  input: EngineComposerSurfaceInput
): EngineComposerSurface {
  // 声明还没到（或问不到 / 门关着）时**照样返回一个面**：presence 表达的是「这是引擎会话」
  // （声明身份），不是「声明到了」。上一版把这两件事挤进一个 optional，于是装配层的
  // `engineComposer ? … : Velar 的 provider 目录` 在门关着的存量引擎会话上落回了一个**可点的**
  // Velar 模型下拉——选一个型号会把 Velar 的 provider/model 写进一条主进程照旧路由给引擎的会话。
  if (input.state.status !== 'ready')
    return {
      capabilities: EngineSessionChatComposerCapabilities,
      modelSelector: undefined,
      modelRunSummary: buildPendingModelRunSummary(input),
      reasoning: undefined,
      goalModeCopy: undefined,
      capabilityControls: [],
    }

  const renderInput: EngineComposerRenderInput = {
    ...input,
    ready: input.state,
    selection: resolveEngineComposerSelection(
      input.state,
      input.draftOverrides,
      input.goalMode
    ),
  }
  const declared = buildDeclaredControls(renderInput)
  return {
    capabilities: {
      ...EngineSessionChatComposerCapabilities,
      goalMode: isPresent(input.state.capabilities.goalMode),
    },
    goalModeCopy: buildEngineGoalModeCopy(input.state, input.locale),
    modelRunSummary: declared.modelSelector
      ? buildSelectedModelRunSummary(renderInput, declared.modelSelector, declared.reasoning)
      : buildPendingModelRunSummary(input),
    ...declared,
  }
}

/**
 * 输入区选择 → 发送 payload 的引擎覆盖项。
 *
 * 只有引擎会话才带这一格：Velar 执行链会话整格缺席（主进程不读它，带上只会让 payload 里多一份
 * 看着像配置的死数据）。`goalMode` 是逐条消息的档，在这里与会话级选择合上。
 *
 * 判据在 `active` 这一格上：**能力声明还没到也要带**。声明要两跳 IPC，而用户完全可能在那之前
 * 就按下发送——按 `selection` 有没有解析出来判，等于「开着目标模式发出去、引擎那边没开」。
 * 目标模式怎么落（plan 档 / 线程目标 / 不支持就忽略）是方言的事，中立层只负责如实携带意图。
 */
export function buildEngineTurnOverrides(input: {
  active: boolean
  selection: Nullable<EngineComposerSelection>
  goalMode: boolean
}): AgentEngineTurnOverrides | undefined {
  if (!input.active) return undefined
  return { ...(input.selection?.overrides ?? {}), goalMode: input.goalMode }
}
