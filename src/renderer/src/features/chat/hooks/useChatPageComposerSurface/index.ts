/**
 * 聊天组合器表面依赖树：
 *
 *   useChatPageComposerSurface
 *   ├─ useChatPageComposerDraftQueueSubmission  → 草稿、队列、提交和桥接
 *   └─ buildChatPageComposerControl             → 将接线映射为组合器控制对象
 */

import { useMemo } from 'react'
import {
  buildEngineComposerSurface,
  type ChatComposerEngineSession,
} from '@agent-engines/renderer/features/chat/buildEngineComposerSurface'
import { useEngineComposerCapabilities } from '@agent-engines/renderer/hooks/useEngineComposerCapabilities'
import { useSessionEngineBinding } from '@agent-engines/renderer/hooks/useSessionEngineBinding'
import type { ChatPromptFeatureId, UserActionCardResult } from '@velaros-ai/agent/protocol'
import type { BrowserElementSelection } from '@velaros-ai/browser/core/contracts'
import { isPresent, toNullable, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { readStringScalar } from '@velaros-ai/core/utils/unknownJsonRecord'
import type { ChatComposerControl } from '@velaros-ai/ui/conversation/composer'

import { getDesktopPromptFeaturesUnavailableForOwners } from '@shared/capabilities/DesktopPromptFeatures'
import { useAppResourcePluginAvailabilitySnapshot } from '@hooks/app/useAppResourcePluginAvailability'
import type { QueuedComposerDraft } from '@hooks/chat/composer/useQueuedComposerDrafts'
import type { ChatMessage } from '@hooks/chat/runtime/models/chatTypes'
import { useChatTurnContext } from '@hooks/chat/turncontext/useChatTurnContext'
import { useMemoizedFn } from '@hooks/generic'
import { useSpaceRuntimeAvailability } from '@hooks/workspace/useSpaceRuntimeGates'
import { mergeChatComposerFiles } from '@utils/chat/chatComposer.utils'
import {
  formatChatComposerLimitViolation,
  getChatComposerDraftLimitViolation,
} from '@utils/chat/chatComposerLimits'
import {
  getActiveAgentModIdsInOverview,
  useShellModOverview,
} from '@/features/shell/contributions/useShellContributions'
import { translateMessage } from '@/i18n'
import { rendererIpc } from '@/ipc'
import { getUnavailableDesktopPromptFeaturesForScope } from '@/runtime/conversation/desktopPromptFeaturePolicy'

import { type ChatSuggestionsState, useChatSuggestions } from '../useChatSuggestions'

import {
  buildChatPageComposerControl,
  type ChatComposerExecutorProjection,
} from './buildChatPageComposerControl'
import type { UseChatPageComposerSurfaceParams } from './composerSurfaceParams'
import { useChatPageComposerDraftQueueSubmission } from './useChatPageComposerDraftQueueSubmission'

export {
  type ChatComposerCapabilities,
  FullChatComposerCapabilities,
} from './buildChatPageComposerControl'
export type { UseChatPageComposerSurfaceParams } from './composerSurfaceParams'

export interface UseChatPageComposerSurfaceReturn {
  addBrowserElementSelection: (selection: BrowserElementSelection) => void
  attachFiles: (files: Iterable<File>) => boolean
  clearBrowserElementSelections: () => void
  control: ChatComposerControl
  preflightUserActionCard: ReturnType<
    typeof useChatPageComposerDraftQueueSubmission
  >['preflightUserActionCard']
  preflightDecisionMessages: ReturnType<
    typeof useChatPageComposerDraftQueueSubmission
  >['preflightDecisionMessages']
  continueGoal: (input: string) => Promise<boolean>
  queuedDrafts: QueuedComposerDraft[]
  restoreMessageToInput: (message: Nullable<ChatMessage>) => Promise<void>
  resolvePreflightUserActionCard: (result: UserActionCardResult) => void
  submitAwaitingInput: (answer: string) => Promise<void>
  suggestions: ChatSuggestionsState & {
    applyLandingSuggestion: (id: string) => void
  }
}

export function useChatPageComposerSurface(
  params: UseChatPageComposerSurfaceParams
): UseChatPageComposerSurfaceReturn {
  // 外部引擎会话：输入区能力全部来自引擎自报声明（`descriptor.composer`），Velar 的
  // provider/模型/运行档/思考深度整格让位。判定读取当前成员的执行体绑定。
  //
  // 这两跳**必须在装配之前**：`active` 同步可得，而声明要两跳 IPC。上一版把声明当唯一判据，
  // 于是声明到达前回落完整 Velar 输入区，每次打开/切换引擎会话都先闪一帧「模型选择 + 运行档 +
  // 思考深度 + 技能菜单」。
  const engineBinding = useSessionEngineBinding(params.currentSession.id)
  // 启用门是**第二个**事实，不能合进绑定：门关着时主进程照旧按 folders.json 把这条会话路由给
  // 引擎协调器并抛「未启用」，所以既不能假装它是 Velar 会话（给一套用不上的控件、打完字才撞墙），
  // 也不能照常问引擎能力（那一跳必抛）。做法是：Velar 控件照样让位，输入区**当场禁用并说明原因**。
  // 判据走空间注册表的 runtimeGate（引擎会话的成员空间恒为 engine），不再内联读那个配置键。
  const enginesEnabled = useSpaceRuntimeAvailability(params.currentSession.space).available
  const engineCapabilities = useEngineComposerCapabilities(
    enginesEnabled ? toNullable(engineBinding?.engineId) : null
  )
  const engineSession: ChatComposerEngineSession = {
    active: isPresent(engineBinding),
    capabilities: engineCapabilities,
  }
  const engineGateClosedNotice =
    isPresent(engineBinding) && !enginesEnabled
      ? translateMessage(params.locale, 'chat.engineSessionDisabledNotice')
      : null
  const wiring = useChatPageComposerDraftQueueSubmission(params, engineSession)

  // 执行体投影：**按绑定（声明身份）判，不按声明到没到判**。
  //
  // 绑定同步可得，能力声明要两跳 IPC，启用门关着时那一跳根本不发。上一版把「投影存不存在」
  // 当成「声明到没到」，于是门关着的存量引擎会话拿到一个**可点的** Velar 模型下拉（判据全文见
  // `ChatComposerExecutorProjection`）。现在只要 folder 绑了引擎，这里就恒是 `engine` 分支，
  // 投影内部再按能力状态决定画哪几格。
  //
  // 它算在**建议那一跳之前**：能力位是 Velar 专属能力的单源，建议是其中一格，那一跳按它决定发不发
  // （纯函数，不引入 hook，因此 hook 顺序不变）。
  const executor: ChatComposerExecutorProjection = engineBinding
    ? {
        kind: 'engine',
        surface: buildEngineComposerSurface({
          engineId: engineBinding.engineId,
          state: engineCapabilities,
          // 与发送装配传的是**同一组入参**（引擎能力状态 + 草稿覆盖项原样），两边调用同一个纯解析器；
          // 任何一侧提前加工入参就会退回「界面一套、请求一套」。
          draftOverrides: wiring.composerDraft.draft.engineOverrides,
          // 声明里的文案是多语的，取哪一格由界面语言决定（main 不往 renderer 塞成品单语文案）。
          locale: params.locale,
          disabled: params.isStreaming,
          onOverrideChange: wiring.composerDraft.setEngineOverride,
        }),
        gateClosedNotice: engineGateClosedNotice,
      }
    : { kind: 'velar' }
  // 引擎会话的能力位由投影给（Velar 专属控件全关，声明没到也一样），**不是**完整 Velar 输入区。
  const composerCapabilities =
    executor.kind === 'engine' ? executor.surface.capabilities : params.composerCapabilities

  const composerWorkspaceSpace = params.composerWorkspaceSpace ?? params.currentSession.space
  // 提示特性可用性收敛到装配层单源（pass-5：ChatInput 不再自读插件快照/空间枚举）：空间不支持的特性
  // ∪ owner Mod 未激活 ∪ owner 插件不可用。Computer Use 只有插件 owner，安装并启用后才
  // 注册工具和 composer 入口；系统权限仍在实际执行时 fail-closed。
  const appResourcePlugins = useAppResourcePluginAvailabilitySnapshot()
  const modOverview = useShellModOverview()
  const unavailablePromptFeatures = useMemo(() => {
    const unavailable = new Set<ChatPromptFeatureId>(
      getUnavailableDesktopPromptFeaturesForScope(composerWorkspaceSpace)
    )
    for (const feature of getDesktopPromptFeaturesUnavailableForOwners({
      activeModIds: getActiveAgentModIdsInOverview(modOverview),
      availablePluginIds: appResourcePlugins.availableIds,
    }))
      unavailable.add(feature)
    return [...unavailable]
  }, [appResourcePlugins.availableIds, composerWorkspaceSpace, modOverview])
  const suggestions = useChatSuggestions({
    currentSession: params.currentSession,
    locale: params.locale,
    messages: params.messages,
    runtime: params.runtime,
    isStreaming: params.isStreaming,
    // 能力位关着 = 这条会话不产 Velar 建议（引擎会话即如此）：连**请求都不发**，不是拿到了再藏起来
    // ——那一跳是一次真实的辅助模型调用，藏起来只省了像素，没省钱。
    enabled: composerCapabilities?.suggestions ?? true,
  })
  const applyLandingSuggestion = useMemoizedFn((id: string): void => {
    const suggestion = suggestions.landing.find((item) => item.id === id)
    if (!suggestion) return
    wiring.composerDraft.replaceWithPrompt(suggestion.prompt)
  })
  // 环境回合上下文：事件驱动快照 → composer chips；用户删掉的 delta 从展示与冻结中排除。
  const turnContextSnapshot = useChatTurnContext(params.currentSession.id, composerWorkspaceSpace)
  const dismissedTurnContextDeltaIds = new Set(
    wiring.composerDraft.draft.dismissedTurnContextDeltaIds
  )
  const turnContextDeltas = (turnContextSnapshot?.deltas ?? []).filter(
    (delta) => !dismissedTurnContextDeltaIds.has(delta.id)
  )
  const openAttachedFile = (file: File): void => {
    const filePath = readStringScalar((file as File & { path?: unknown }).path)?.trim()
    if (!filePath) return

    void rendererIpc.system.openPath(params.currentSession.id, filePath)
  }

  const control = buildChatPageComposerControl({
    capabilities: composerCapabilities,
    executor,
    lockedPromptFeatures: params.lockedPromptFeatures,
    manualTestPrompts: params.manualTestPrompts,
    onOpenFile: openAttachedFile,
    onOpenSkillDetail: params.onOpenSkillDetail,
    placeholder: params.placeholder,
    followUpSuggestions: suggestions.followUp,
    selectedFollowUpSuggestionId: toOptional(suggestions.selectedFollowUpId),
    onSelectFollowUpSuggestion: suggestions.selectFollowUp,
    runtime: params.runtime,
    stopStreaming: params.stopStreaming,
    turnContextDeltas,
    promptFeatureAvailability: {
      unavailablePromptFeatures,
      // 能力目录只等 Mod overview；资源市场查询失败不应让 composer 卡在未解析态。
      resourceAvailabilityResolved: modOverview !== null,
      localWhisperAvailable: appResourcePlugins.availableIds.has('whisper'),
    },
    wiring,
  })
  const attachFiles = useMemoizedFn((files: Iterable<File>): boolean => {
    const attachments = control.input.attachments
    if (!attachments.onFilesChange) return false

    const mergedFiles = mergeChatComposerFiles(attachments.files, files)
    const violation = getChatComposerDraftLimitViolation({
      input: control.input.input.value,
      files: mergedFiles,
    })
    if (violation) {
      throw new AppError(
        'VALIDATION',
        formatChatComposerLimitViolation(violation, (key, values) =>
          translateMessage(params.locale, key, values)
        )
      )
    }

    if (mergedFiles.length !== attachments.files.length) {
      attachments.onFilesChange(mergedFiles)
    }
    return true
  })
  return {
    addBrowserElementSelection: wiring.composerDraft.addBrowserElementSelection,
    attachFiles,
    clearBrowserElementSelections: wiring.composerDraft.clearBrowserElementSelections,
    control,
    preflightUserActionCard: wiring.preflightUserActionCard,
    preflightDecisionMessages: wiring.preflightDecisionMessages,
    continueGoal: wiring.continueGoal,
    queuedDrafts: wiring.queuedDrafts,
    restoreMessageToInput: wiring.restoreMessageToInput,
    resolvePreflightUserActionCard: wiring.resolvePreflightUserActionCard,
    submitAwaitingInput: wiring.submitAwaitingInput,
    suggestions: {
      ...suggestions,
      applyLandingSuggestion,
    },
  }
}
