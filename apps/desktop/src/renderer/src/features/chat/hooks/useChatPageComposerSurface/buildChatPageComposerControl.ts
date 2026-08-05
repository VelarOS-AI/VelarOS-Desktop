/**
 * 从接线输出和外壳专用属性纯组装聊天组合器控制对象。
 *
 * 依赖聊天组合器组件和草稿队列提交钩子。
 */
import type {
  AppLocale,
  ChatPromptFeatureId,
  ChatSuggestionItem,
  TurnContextDelta,
} from '@velaros-ai/agent/protocol'
import { isPresent, optionalWhen, toOptional } from '@velaros-ai/core'
import type { ChatComposerControl } from '@velaros-ai/ui/conversation/composer'
import type {
  ChatInputManualTestPromptOption,
  ChatInputMentionables,
  ChatInputSkillDetailHandler,
} from '@velaros-ai/ui/conversation/composer'

import {
  isComposerMentionSourceId,
  readComposerMentionSource,
} from '@features/chat/composer/composerMentionSourceRegistry'
import type { ChatRuntimeState } from '@hooks/chat/runtime/models/chatTypes'
import { translateMessage } from '@/i18n'
import {
  projectPromptFeaturesForConversationUi,
  projectTurnContextDeltasForConversationUi,
} from '@/runtime/conversation/projectProductConversationForUi'

import type { EngineComposerSurface } from './buildEngineComposerSurface'
import type { UseChatPageComposerDraftQueueSubmissionReturn } from './useChatPageComposerDraftQueueSubmission'

/**
 * 组合器「+」菜单各能力的可见性开关。
 *
 * 用于让专用 agent surface（如记忆管理台）只暴露自身需要的控制，其余聊天页能力在「+」菜单隐藏。
 * 每一项关闭后，对应的回调不会写入组合器控制对象，`ChatInput` 据此隐藏菜单条目与活动芯片。
 */
export interface ChatComposerCapabilities {
  attachFiles: boolean
  promptFeatures: boolean
  skills: boolean
  manualTests: boolean
  goalMode: boolean
  planMode: boolean
  /**
   * 以下三格是 **Velar 执行链专属**的控件：运行档（上下文治理）、思考深度（Velar 的
   * `reasoningLevel`）、纯聊天模式。外部 agent 引擎自管上下文与推理，一个都不读——
   * 显示它们就是让用户配一个执行体根本不看的东西（真机截图实锤）。
   * 引擎会话把这三格关掉，改由引擎自报的模型 / 推理档控件承接。
   */
  runProfile: boolean
  thinkingDepth: boolean
  pureChat: boolean
  /**
   * 起手 / 下一步建议（Velar **辅助模型**生成的那两块）。
   *
   * 判决（第五轮 ②，真机截图）：一条已经一来一回的 codex 会话，输入框上方仍占着一大块三条
   * 「你能做哪些具体的编程任务？…」——那不是静态起手语，是 `generateChatSuggestions` 拿 Velar
   * 自己的辅助模型**为引擎会话现编的**。三条判据都指向关掉：
   *  1. 内容作者错了。这一批的主线是「引擎会话里显示的是引擎说的话」；这块正文由 Velar 的模型
   *     读着引擎的转录现编，还占据输入区上方的主要面积，是同一条主线上最大的一块反例。
   *  2. 代价是真金白银。每一轮跑完都额外烧一次 Velar 的辅助模型调用，而引擎会话的用户完全
   *     可能一个 Velar provider 都没配（他用的是 Claude Code / Codex 自己的订阅）。
   *  3. 引擎给不出替代品。两家协议（Agent SDK / app-server）都没有「下一步建议」这一面，
   *     所以正确答案是**这一格不渲染**，而不是换个来源填上——将来哪个引擎声明了这一面，
   *     再按声明渲染，与模型/推理档两格同一条路。
   *
   * 与其余 Velar 专属能力位同住一格，是为了让「引擎会话里 Velar 专属能力全关」仍然只有
   * {@link EngineSessionChatComposerCapabilities} 一处判断，不在装配层另写一条
   * `engineBinding ? …` 的散装分支。
   */
  suggestions: boolean
}

/** 聊天页默认拥有全部组合器能力。 */
export const FullChatComposerCapabilities: ChatComposerCapabilities = {
  attachFiles: true,
  promptFeatures: true,
  skills: true,
  manualTests: true,
  goalMode: true,
  planMode: true,
  runProfile: true,
  thinkingDepth: true,
  pureChat: true,
  suggestions: true,
}

/**
 * 这条会话由谁执行 —— 输入区装配的**第一分派轴**。
 *
 * ## 为什么是必填的判别联合，而不是一个可选的 `engineComposer`
 * 判决（第四轮 ①）：上一版用 `engineComposer?: EngineComposerSurface` 的**存在性**同时表达两件事
 * ——「这是引擎会话」与「引擎能力声明到了」。两件事在时间上不同步（声明要两跳 IPC，启用门关着时
 * 那一跳根本不发），于是：
 *  - 关掉「设置 → 系统 → 外部智能体引擎」后停在一条存量 codex 会话上，能力那一跳不发 →
 *    `engineComposer` 缺席 → `modelSelector` 落回 Velar 的 provider/模型下拉，而它的 `disabled`
 *    只跟 isStreaming/isModelSaving/isAwaitingInteraction，**是可点的**：选一个型号会把 Velar 的
 *    provider/model 写进一条主进程照旧路由给引擎协调器的会话。文本框禁用着、旁边挂个能用的
 *    AirJelly 菜单。
 *  - 即使门开着，每次打开/切换引擎会话，hop-1 回来之前也会闪一帧 Velar 的模型选择器。
 *
 * 所以判据换成**声明身份**（这条会话的 folder 绑没绑引擎，同步可得），并用类型钉死：
 * 这一格必填、是判别联合，装配处对 `kind` 走穷尽 switch。「引擎会话但声明没到」在类型上落在
 * `engine` 分支里（`surface` 恒存在，只是里面没有引擎控件），**没有任何取值能把它表达成
 * `velar`**——这正是上一版那条破口在类型上被封死的地方。
 */
export type ChatComposerExecutorProjection =
  | { kind: 'velar' }
  | {
      kind: 'engine'
      /**
       * 外部引擎会话的输入区投影（引擎自报声明 → composer 格子）。
       *
       * 恒存在：声明还没到时它给的是「Velar 控件全关 + 引擎控件一格都没有」的 fail-closed 面。
       */
      surface: EngineComposerSurface
      /**
       * 引擎启用门关着时的说明文案；**存在即禁用输入区**（一个字段，不用「布尔 + 文案」两格）。
       *
       * 判据：门关着时主进程照旧按 `folders.json` 把这条会话路由给引擎协调器并抛「未启用」，
       * 所以这条会话此刻**谁都执行不了**。上一版在这种状态下给出一个只有文本框和发送键的输入区
       * （Velar 控件被引擎档关掉、引擎控件因为 IPC 抛错一格都没到），用户打完字按发送才撞墙。
       * 与其在发送时报错，不如当场说清楚：到设置里把开关打开。
       *
       * 它落在 `engine` 分支里而不是平级一格：Velar 会话不可能有引擎启用门的问题，平级就等于
       * 允许一个表达不出的状态存在。
       */
      gateClosedNotice: Nullable<string>
    }

export interface BuildChatPageComposerControlArgs {
  capabilities?: ChatComposerCapabilities
  /** 界面语言：`@` 可引用项的表头/移除文案按来源声明的 key 就地翻译。 */
  locale: AppLocale
  lockedPromptFeatures?: ChatPromptFeatureId[]
  manualTestPrompts?: ChatInputManualTestPromptOption[]
  followUpSuggestions?: ChatSuggestionItem[]
  selectedFollowUpSuggestionId?: LooseOptional<string>
  onSelectFollowUpSuggestion?: (id: string) => void
  onOpenFile?: (file: File) => void | Promise<void>
  onOpenSkillDetail?: ChatInputSkillDetailHandler
  placeholder: string
  runtime: ChatRuntimeState
  stopStreaming: () => void
  /** 环境回合上下文待附加 delta（已减 dismissed）。 */
  turnContextDeltas?: TurnContextDelta[]
  /**
   * 这条会话由谁执行（必填）。命中 `engine` 时 `modelSelector` / `reasoning` /
   * `capabilityControls` 三格改由引擎投影供，Velar 的 provider 目录整格让位——engine 会话里
   * Velar 的 provider/模型一个都不生效，**与声明到没到无关**。
   */
  executor: ChatComposerExecutorProjection
  /** 提示特性可用性能力位（装配层从空间描述符 + 插件快照派生；pass-5 起壳件按此分派）。 */
  promptFeatureAvailability?: {
    unavailablePromptFeatures: ChatPromptFeatureId[]
    resourceAvailabilityResolved: boolean
    localWhisperAvailable: boolean
  }
  wiring: Pick<
    UseChatPageComposerDraftQueueSubmissionReturn,
    | 'composerDraft'
    | 'composerModeControls'
    | 'composerOptions'
    | 'handleSend'
    | 'isAwaitingInput'
    | 'isAwaitingInteraction'
    | 'isPlanModePreflightPending'
    | 'isStreaming'
    | 'queuedComposerDrafts'
    | 'guideQueuedComposerDraft'
    | 'returnQueuedComposerDraftToInput'
  >
}

export function resolveChatPageComposerCanStopRun({
  isStreaming,
  runtime,
}: {
  isStreaming: boolean
  runtime: Pick<ChatRuntimeState, 'status' | 'teamPhase'>
}): boolean {
  return resolveChatPageComposerRunActive({ isStreaming, runtime })
}

function resolveChatPageComposerRunActive({
  isStreaming,
  runtime,
}: {
  isStreaming: boolean
  runtime: Pick<ChatRuntimeState, 'status'>
}): boolean {
  return (
    runtime.status === 'running' ||
    runtime.status === 'awaiting-confirmation' ||
    runtime.status === 'awaiting-input' ||
    (isStreaming && runtime.status === 'idle')
  )
}

export function buildChatPageComposerControl({
  capabilities = FullChatComposerCapabilities,
  locale,
  lockedPromptFeatures,
  manualTestPrompts,
  followUpSuggestions,
  selectedFollowUpSuggestionId,
  onSelectFollowUpSuggestion,
  onOpenFile,
  onOpenSkillDetail,
  placeholder,
  runtime,
  stopStreaming,
  turnContextDeltas,
  promptFeatureAvailability,
  executor,
  wiring,
}: BuildChatPageComposerControlArgs): ChatComposerControl {
  // 引擎投影与门文案从判别联合里取一次；`velar` 分支两格都缺席，类型上就不可能「Velar 会话
  // 却带着引擎的模型选择器」或「Velar 会话被引擎启用门禁用」。
  const engineComposer = executor.kind === 'engine' ? executor.surface : undefined
  const engineGateClosedNotice =
    executor.kind === 'engine' ? toOptional(executor.gateClosedNotice) : undefined
  // `@` 可引用项：壳只认注册表里的**来源声明**，不认识任何具体 sourceId（game 是可拆 mod）。
  const mentionDeltas =
    turnContextDeltas?.filter((delta) => isComposerMentionSourceId(delta.sourceId)) ?? []
  const mentionSource = readComposerMentionSource(mentionDeltas[0]?.sourceId ?? '')
  const mentionables: ChatInputMentionables | undefined =
    mentionDeltas.length > 0
      ? {
          available: mentionDeltas.map((delta) => ({
            id: delta.id,
            label: delta.label,
            body: delta.summaryText,
          })),
          selectedIds: mentionDeltas.map((delta) => delta.id),
          // 表头/移除文案由来源声明；缺席时 ChatInput 回落通用文案。
          header: mentionSource
            ? translateMessage(locale, mentionSource.headerKey)
            : undefined,
          deleteLabel: mentionSource
            ? translateMessage(locale, mentionSource.removeLabelKey)
            : undefined,
          onToggleSelected: (id, selected) => {
            if (!selected) wiring.composerDraft.dismissTurnContextDelta(id)
          },
          onDelete: wiring.composerDraft.dismissTurnContextDelta,
        }
      : undefined
  const { draft } = wiring.composerDraft
  const isRunActive = resolveChatPageComposerRunActive({
    isStreaming: wiring.isStreaming,
    runtime,
  })

  return {
    scopeKey: wiring.composerDraft.scopeKey,
    input: {
      input: {
        value: draft.input,
        selection: draft.selection,
        placeholder: engineGateClosedNotice ?? placeholder,
        suggestion: {
          options: followUpSuggestions,
          selectedId: selectedFollowUpSuggestionId,
          onSelect: onSelectFollowUpSuggestion,
        },
        disabled:
          isPresent(engineGateClosedNotice) ||
          wiring.isAwaitingInteraction ||
          wiring.isPlanModePreflightPending,
        onValueChange: wiring.composerDraft.setInput,
        onSelectionChange: wiring.composerDraft.setSelection,
        virtualPasteReferences: draft.virtualPasteReferences,
        onVirtualPasteReferencesChange: wiring.composerDraft.setVirtualPasteReferences,
        onSend: wiring.handleSend,
      },
      attachments: {
        files: draft.files,
        onOpenFile: optionalWhen(capabilities.attachFiles, onOpenFile),
        onFilesChange: optionalWhen(
          capabilities.attachFiles &&
            !(wiring.isAwaitingInput || wiring.isPlanModePreflightPending),
          wiring.composerDraft.setFiles
        ),
      },
      queue: {
        queuedDrafts: wiring.queuedComposerDrafts.drafts,
        isQueueDraining: wiring.queuedComposerDrafts.isDraining,
        onQueuedDraftMove: wiring.queuedComposerDrafts.moveDraft,
        onQueuedDraftRemove: wiring.queuedComposerDrafts.removeDraft,
        onQueuedDraftUpdate: wiring.queuedComposerDrafts.updateDraft,
        onQueuedDraftGuide: wiring.guideQueuedComposerDraft,
        onQueuedDraftReturnToInput: wiring.returnQueuedComposerDraftToInput,
        onQueuedDraftRunNow: wiring.queuedComposerDrafts.runDraftNow,
      },
      execution: {
        ...wiring.composerOptions.execution,
        goalMode: draft.goalMode,
        // 引擎会话的目标模式**入口相同、语义不同**：开关照常在，落法由方言按自己声明的机制翻译
        // （Claude → 原生 plan 档；Codex → 原生 thread/goal，两家本轮都只读）。
        //
        // 文案因此**必须**走引擎声明：上一版沿用 Velar 的「目标模式：模型会持续推进，直到目标
        // 完成」，与引擎真跑的「本轮只读」正好相反——用户只看得到错的那句。声明没到就缺席，
        // 组件库回落包内文案的那一格此时开关本身也关着（能力位 fail-closed）。
        goalModeCopy: toOptional(engineComposer?.goalModeCopy),
        onGoalModeChange: optionalWhen(capabilities.goalMode, wiring.composerDraft.setGoalMode),
        // 计划模式与目标模式同轴：2026-08-06 拆轴前它经 `promptFeatures` 数组进出，
        // 于是输入区得同时读「能力数组」和「执行控件」才知道当前模式，两条链的启用条件也不同
        // （`canTogglePlanFeature` 曾挂在 `onPromptFeaturesChange` 上）。
        planMode: draft.planMode,
        onPlanModeChange: optionalWhen(capabilities.planMode, wiring.composerDraft.setPlanMode),
      },
      runProfile: optionalWhen(capabilities.runProfile, {
        value: draft.runProfile,
        disabled:
          wiring.isStreaming || wiring.isAwaitingInteraction || wiring.isPlanModePreflightPending,
        onChange: wiring.composerDraft.setRunProfile,
      }),
      thinkingDepth: optionalWhen(capabilities.thinkingDepth, {
        value: draft.thinkingDepth,
        disabled:
          wiring.isStreaming || wiring.isAwaitingInteraction || wiring.isPlanModePreflightPending,
        onChange: wiring.composerDraft.setThinkingDepth,
      }),
      thinkingVisibility: {
        value: draft.showThinkingProcess,
        // 这是纯展示开关，运行中也允许即时隐藏/恢复，不参与执行状态。
        // 引擎会话也保留：它只决定要不要把思考过程画出来，与谁在执行无关。
        onChange: wiring.composerDraft.setShowThinkingProcess,
      },
      pureChat: optionalWhen(
        capabilities.pureChat && isPresent(wiring.composerModeControls.setPureChatMode),
        {
          value: wiring.composerModeControls.pureChatMode,
          disabled:
            wiring.isStreaming || wiring.isAwaitingInteraction || wiring.isPlanModePreflightPending,
          onChange: wiring.composerModeControls.setPureChatMode!,
        }
      ),
      features: {
        browserElementSelections: draft.browserElementSelections,
        unavailablePromptFeatures: promptFeatureAvailability
          ? projectPromptFeaturesForConversationUi(
              promptFeatureAvailability.unavailablePromptFeatures
            )
          : undefined,
        resourceAvailabilityResolved: promptFeatureAvailability?.resourceAvailabilityResolved,
        localWhisperAvailable: promptFeatureAvailability?.localWhisperAvailable,
        // 走 mention 面的来源不重复出现在 chips 面。
        turnContextDeltas: turnContextDeltas
          ? projectTurnContextDeltasForConversationUi(
              turnContextDeltas.filter((delta) => !isComposerMentionSourceId(delta.sourceId))
            )
          : undefined,
        mentionables,
        onDismissTurnContextDelta: wiring.composerDraft.dismissTurnContextDelta,
        lockedPromptFeatures: projectPromptFeaturesForConversationUi(lockedPromptFeatures ?? []),
        promptFeatures: projectPromptFeaturesForConversationUi(draft.promptFeatures),
        availableSkills: wiring.composerOptions.availableSkillOptions,
        selectedSkillIds: draft.selectedSkillIds,
        manualTestPrompts: optionalWhen(capabilities.manualTests, manualTestPrompts),
        onRemoveBrowserElementSelection: wiring.composerDraft.removeBrowserElementSelection,
        onOpenSkillDetail: optionalWhen(capabilities.skills, onOpenSkillDetail),
        onPromptFeaturesChange: optionalWhen(
          capabilities.promptFeatures,
          wiring.composerDraft.setPromptFeatures
        ),
        onSelectedSkillIdsChange: optionalWhen(
          capabilities.skills,
          wiring.composerDraft.setSelectedSkillIds
        ),
      },
      streaming: {
        isStreaming: isRunActive,
        canStop: resolveChatPageComposerCanStopRun({ isStreaming: isRunActive, runtime }),
        onStop: stopStreaming,
      },
    },
    // 引擎会话：模型目录与推理档由引擎自报（Velar 的 provider 目录整格让位）；
    // 闭集档（语气等）走声明式 capabilityControls，不为它们各造一个组件。
    //
    // **按执行体身份分派，不按「声明到没到」分派**（第四轮 ①）：`engine` 分支恒不给 Velar 的
    // provider 下拉，哪怕声明还没到、哪怕启用门关着。判据见 ChatComposerExecutorProjection。
    modelSelector:
      executor.kind === 'engine'
        ? toOptional(executor.surface.modelSelector)
        : wiring.composerOptions.modelSelector,
    // 模型目录问不到时接管摘要按钮：包内回落的「选择模型 / 自动」在引擎会话里是做不到的承诺。
    modelRunSummary: toOptional(engineComposer?.modelRunSummary),
    reasoning: toOptional(engineComposer?.reasoning),
    capabilityControls: engineComposer?.capabilityControls,
  }
}
