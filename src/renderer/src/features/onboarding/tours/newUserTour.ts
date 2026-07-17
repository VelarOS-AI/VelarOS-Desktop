/**
 * 新用户功能引导（当前版，偏好与决策驱动）：
 * 欢迎 → 官方成员专属 AirJelly 推荐与插件市场说明（普通用户后置说明市场）
 * → 聊天讲解 → 三工作区三选一 → 选择感兴趣的话题 →
 * 亲手发送 → 聚光输出区等完整回答 → 决定继续追问或进入下一步 → 通用设置 → 收尾。
 *
 * 这里只保留当前版本的步骤定义，不维护旧版步骤分支；引擎与 UI 不感知具体步骤。
 * 内容大改时更新 version，让旧完成记录失效并重新展示当前版。
 */
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { TimerScope } from '@velaros/core/utils/TimerScope'

import {
  OnboardingBrowserElementPickerFinishedEventName,
  OnboardingComposerAddMenuOpenedEventName,
  OnboardingComposerModelMenuOpenedEventName,
  OnboardingProjectBoundEventName,
  OnboardingWorkspaceDemoSelectedEventName,
  resetOnboardingInteractionState,
} from '@utils/onboarding/onboardingInteractionEvents'
import { rendererIpc } from '@/ipc'

import { resolveHookEventAfterSequence } from '../model/hookEventCursor'
import { selectTourBranch } from '../model/tourController'
import type { TourDefinition, TourEligibilityContext, TourStepDefinition } from '../model/tourTypes'

const AirJellyPluginId = 'airjelly-injector'
let activeOnboardingSessionId: Nullable<string> = null

const SystemTopicChoices = [
  {
    labelKey: 'tour.systemTopicFiles',
    promptKey: 'tour.systemTopicFilesPrompt',
    icon: 'folder',
  },
  {
    labelKey: 'tour.systemTopicDocuments',
    promptKey: 'tour.systemTopicDocumentsPrompt',
    icon: 'file-text',
  },
  {
    labelKey: 'tour.systemTopicPlan',
    promptKey: 'tour.systemTopicPlanPrompt',
    icon: 'list-checks',
  },
  {
    labelKey: 'tour.systemTopicEmail',
    promptKey: 'tour.systemTopicEmailPrompt',
    icon: 'pencil',
  },
] as const
export const NewUserProjectTopicChoices = [
  {
    labelKey: 'tour.projectTopicStructure',
    promptKey: 'tour.projectTopicStructurePrompt',
    icon: 'tree',
  },
  {
    labelKey: 'tour.projectTopicEntry',
    promptKey: 'tour.projectTopicEntryPrompt',
    icon: 'file-code',
  },
  {
    labelKey: 'tour.projectTopicRun',
    promptKey: 'tour.projectTopicRunPrompt',
    icon: 'terminal',
  },
  {
    labelKey: 'tour.projectTopicRisk',
    promptKey: 'tour.projectTopicRiskPrompt',
    icon: 'shield-check',
  },
] as const
const BrowserPageChoices = [
  {
    labelKey: 'tour.browserPageCustom',
    promptKey: 'tour.browserPageCustomPrompt',
    icon: 'pencil',
    browserAddress: '',
  },
  {
    labelKey: 'tour.browserPageTechNews',
    promptKey: 'tour.browserPageTechNewsPrompt',
    icon: 'news',
    browserAddress: 'https://news.ycombinator.com/',
  },
  {
    labelKey: 'tour.browserPageOpenSource',
    promptKey: 'tour.browserPageOpenSourcePrompt',
    icon: 'file-code',
    browserAddress: 'https://github.com/trending',
  },
  {
    labelKey: 'tour.browserPageTutorial',
    promptKey: 'tour.browserPageTutorialPrompt',
    icon: 'book',
    browserAddress: 'https://developer.mozilla.org/docs/Learn_web_development',
  },
] as const

interface ComposerTourStepOptions {
  location?: TourStepDefinition['location']
  runtimeBranch?: TourStepDefinition['runtimeBranch']
}

/** 选题之后先认识“+”和模型档位，再允许发送；三个工作区与 Workbench 共用。 */
export function buildNewUserComposerPreparationSteps(
  idPrefix: string,
  options: ComposerTourStepOptions = {}
): TourStepDefinition[] {
  const shared = {
    location: options.location,
    runtimeBranch: options.runtimeBranch,
    lockComposerSend: true,
  }

  return [
    {
      id: `${idPrefix}-add-menu-open`,
      anchorId: 'chat-add-menu-trigger',
      titleKey: 'tour.composerAddOpenTitle',
      bodyKey: 'tour.composerAddOpenBody',
      hintKey: 'tour.composerAddOpenHint',
      placement: 'top',
      advance: { kind: 'event', event: 'composer-add-menu-opened' },
      allowSkipStep: true,
      skipTargetStepId: `${idPrefix}-model-menu-open`,
      missingAnchor: 'center',
      ...shared,
    },
    {
      id: `${idPrefix}-add-menu`,
      anchorId: 'chat-add-menu',
      titleKey: 'tour.composerAddMenuTitle',
      bodyKey: 'tour.composerAddMenuBody',
      ctaKey: 'tour.composerMenuDone',
      placement: 'right',
      closeComposerMenusOnAdvance: true,
      missingAnchor: 'skip',
      anchorTimeoutMs: 800,
      retreatTargetStepId: `${idPrefix}-add-menu-open`,
      advance: { kind: 'next' },
      ...shared,
    },
    {
      id: `${idPrefix}-model-menu-open`,
      anchorId: 'chat-model-run-controls',
      titleKey: 'tour.modelChoiceOpenTitle',
      bodyKey: 'tour.modelChoiceOpenBody',
      hintKey: 'tour.modelChoiceOpenHint',
      placement: 'top',
      advance: { kind: 'event', event: 'composer-model-menu-opened' },
      allowSkipStep: true,
      skipTargetStepId: `${idPrefix}-send`,
      retreatTargetStepId: `${idPrefix}-add-menu-open`,
      missingAnchor: 'center',
      ...shared,
    },
    {
      id: `${idPrefix}-model-menu`,
      anchorId: 'chat-model-run-menu',
      titleKey: 'tour.modelChoiceTitle',
      bodyKey: 'tour.modelChoiceBody',
      ctaKey: 'tour.modelChoiceDone',
      placement: 'right',
      closeComposerMenusOnAdvance: true,
      missingAnchor: 'skip',
      anchorTimeoutMs: 800,
      retreatTargetStepId: `${idPrefix}-model-menu-open`,
      advance: { kind: 'next' },
      ...shared,
    },
  ]
}

/** 非浏览器工作区回答结束后按真实内容选讲；文件/网页链接不存在就快速跳过。 */
export function buildNewUserResponseDetailSteps(
  idPrefix: string,
  options: ComposerTourStepOptions = {}
): TourStepDefinition[] {
  const shared = {
    location: options.location,
    runtimeBranch: options.runtimeBranch,
    missingAnchor: 'skip' as const,
    anchorTimeoutMs: 300,
  }

  return [
    {
      id: `${idPrefix}-result-link`,
      anchorId: 'chat-result-link',
      titleKey: 'tour.resultLinkTitle',
      bodyKey: 'tour.resultLinkBody',
      placement: 'right',
      advance: { kind: 'next' },
      retreatTargetStepId: `${idPrefix}-topic`,
      ...shared,
    },
  ]
}

function resetNewUserTourRuntime(): void {
  activeOnboardingSessionId = null
  resetOnboardingInteractionState()
}

/** 插件推荐屏资格：仅官方成员，且当前目录确实下发了 AirJelly。 */
function isPluginOfferEligible(context: TourEligibilityContext): boolean {
  return context.officialAccount && context.plugins.some((plugin) => plugin.id === AirJellyPluginId)
}

export const NewUserTour: TourDefinition = {
  id: 'new-user',
  version: 23,
  onStart: resetNewUserTourRuntime,
  eventSources: {
    'composer-add-menu-opened': (emit) => {
      window.addEventListener(OnboardingComposerAddMenuOpenedEventName, emit, { once: true })
      return () => window.removeEventListener(OnboardingComposerAddMenuOpenedEventName, emit)
    },
    'composer-model-menu-opened': (emit) => {
      window.addEventListener(OnboardingComposerModelMenuOpenedEventName, emit, { once: true })
      return () => window.removeEventListener(OnboardingComposerModelMenuOpenedEventName, emit)
    },
    /** 只认本步骤开始后的真实 UI 发送，并记下成员 session 供“等完整回答”使用。 */
    'chat-turn-started': (emit) => {
      const timers = new TimerScope({ name: 'tour.chatTurnStarted' })
      const startedAt = Date.now()
      activeOnboardingSessionId = null
      let baseline = 0
      let polling = false
      const poll = (): void => {
        if (polling) return
        polling = true
        void rendererIpc.hooks
          .listVelarHookEvents({
            afterSequence: Math.max(baseline, 0),
            limit: 50,
            kinds: ['chat.send.accepted'],
          })
          .then((result) => {
            if (timers.isDisposed || !result.ok) return
            baseline = Math.max(baseline, resolveHookEventAfterSequence(result.data.nextSequence))
            const accepted = result.data.events.find(
              (event) =>
                event.kind === 'chat.send.accepted' &&
                event.timestamp >= startedAt &&
                !!event.sessionId
            )
            if (!accepted?.sessionId) return
            activeOnboardingSessionId = accepted.sessionId
            emit()
          })
          .finally(() => {
            polling = false
          })
      }
      poll()
      timers.every(500, poll, { label: 'tour.chatTurnStartedPoll' })
      return () => timers.dispose()
    },
    /** 发送后锁在输出区；主进程确认该成员彻底空闲后才展示下一次决策。 */
    'chat-turn-completed': (emit) => {
      const timers = new TimerScope({ name: 'tour.chatTurnCompleted' })

      const waitUntilSettled = async (): Promise<void> => {
        const sessionId = activeOnboardingSessionId
        if (!sessionId) {
          timers.after(300, () => void waitUntilSettled(), {
            label: 'tour.chatTurnSessionWait',
          })
          return
        }

        const result = await rendererIpc.hooks.invokeVelarHookCommand({
          kind: 'wait_for_idle',
          source: 'onboarding-tour',
          sessionId,
          timeoutMs: 30_000,
        })
        if (timers.isDisposed) return

        const commandResult = result.ok ? result.data : null
        const state = commandResult?.data ?? {}
        const settled =
          result.ok &&
          commandResult?.ok === true &&
          state.found !== false &&
          state.timedOut !== true &&
          state.running !== true &&
          state.pendingPrompt !== true &&
          state.hasPendingConfirmation !== true &&
          state.hasPendingInput !== true &&
          Number(state.queuedInputs ?? 0) === 0
        if (settled) {
          emit()
          return
        }

        timers.after(600, () => void waitUntilSettled(), {
          label: 'tour.chatTurnCompletedRetry',
        })
      }

      void waitUntilSettled()
      return () => timers.dispose()
    },
    'workspace-demo-selected': (emit) => {
      const handleSelected = (event: Event): void => {
        if (!(event instanceof CustomEvent)) return
        const detail = event.detail as { space?: unknown; entry?: unknown }
        const space = detail?.space
        if (
          space !== WorkspaceSpaceKind.System &&
          space !== WorkspaceSpaceKind.Project &&
          space !== WorkspaceSpaceKind.Browser
        )
          return

        selectTourBranch('workspace-demo', space)
        emit()
      }
      window.addEventListener(OnboardingWorkspaceDemoSelectedEventName, handleSelected)
      return () =>
        window.removeEventListener(OnboardingWorkspaceDemoSelectedEventName, handleSelected)
    },
    'project-bound': (emit) => {
      window.addEventListener(OnboardingProjectBoundEventName, emit, { once: true })
      return () => window.removeEventListener(OnboardingProjectBoundEventName, emit)
    },
    'browser-element-picker-finished': (emit) => {
      window.addEventListener(OnboardingBrowserElementPickerFinishedEventName, emit, { once: true })
      return () => window.removeEventListener(OnboardingBrowserElementPickerFinishedEventName, emit)
    },
  },
  steps: [
    {
      id: 'welcome',
      titleKey: 'tour.welcomeTitle',
      bodyKey: 'tour.welcomeBody',
      ctaKey: 'tour.welcomeCta',
      advance: { kind: 'next' },
    },
    {
      id: 'profile-preferences',
      titleKey: 'tour.profileTitle',
      bodyKey: 'tour.profileBody',
      hintKey: 'tour.profileHint',
      content: 'onboarding-profile',
      advance: { kind: 'anchor-click' },
    },
    {
      id: 'plugin-offer',
      titleKey: 'tour.pluginOfferTitle',
      bodyKey: 'tour.pluginOfferBody',
      content: 'plugin-offer',
      ctaKey: 'tour.next',
      advance: { kind: 'next' },
      when: isPluginOfferEligible,
    },
    {
      id: 'chat-home',
      anchorId: 'sidebar-nav-chat',
      titleKey: 'tour.chatHomeTitle',
      bodyKey: 'tour.chatHomeBody',
      hintKey: 'tour.chatHomeHint',
      location: { page: 'chat' },
      placement: 'right',
      advance: { kind: 'anchor-click' },
    },
    {
      id: 'workspace-launcher-pick',
      anchorId: 'workspace-launcher-options',
      titleKey: 'tour.workspaceLauncherTitle',
      bodyKey: 'tour.workspaceLauncherBody',
      hintKey: 'tour.workspaceLauncherHint',
      location: { page: 'chat' },
      placement: 'left',
      missingAnchor: 'center',
      anchorTimeoutMs: 600,
      fallbackBranches: [{ group: 'workspace-demo', value: WorkspaceSpaceKind.System }],
      advance: { kind: 'event', event: 'workspace-demo-selected' },
    },
    {
      id: 'system-topic',
      titleKey: 'tour.systemTopicTitle',
      bodyKey: 'tour.topicChoiceBody',
      content: 'topic-choice',
      topicChoices: SystemTopicChoices,
      topicChoiceWorkspace: WorkspaceSpaceKind.System,
      retreatTargetStepId: 'chat-home',
      advance: { kind: 'anchor-click' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.System },
    },
    ...buildNewUserComposerPreparationSteps('system', {
      location: { page: 'chat' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.System },
    }),
    {
      id: 'system-send',
      anchorId: 'chat-composer',
      titleKey: 'tour.topicSendTitle',
      bodyKey: 'tour.topicSendBody',
      hintKey: 'tour.topicSendHint',
      location: { page: 'chat' },
      placement: 'top',
      missingAnchor: 'center',
      advance: { kind: 'event', event: 'chat-turn-started' },
      allowSkipStep: true,
      retreatTargetStepId: 'system-model-menu-open',
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.System },
    },
    {
      id: 'system-output',
      anchorId: 'chat-output',
      titleKey: 'tour.chatOutputTitle',
      bodyKey: 'tour.chatOutputBody',
      hintKey: 'tour.chatOutputHint',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'center',
      scrollTargetAnchorId: 'chat-output',
      advance: { kind: 'event', event: 'chat-turn-completed' },
      allowSkipStep: true,
      retreatTargetStepId: 'system-topic',
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.System },
    },
    ...buildNewUserResponseDetailSteps('system', {
      location: { page: 'chat' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.System },
    }),
    {
      id: 'system-followup',
      titleKey: 'tour.chatFollowupTitle',
      bodyKey: 'tour.chatFollowupBody',
      hintKey: 'tour.chatFollowupHint',
      content: 'chat-followup-choice',
      followupTargetStepId: 'system-free-chat',
      followupNextStepId: 'workspace-spaces',
      retreatTargetStepId: 'system-topic',
      advance: { kind: 'anchor-click' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.System },
    },
    {
      id: 'system-free-chat',
      anchorId: 'chat-conversation',
      titleKey: 'tour.chatFreeConversationTitle',
      bodyKey: 'tour.chatFreeConversationBody',
      ctaKey: 'tour.chatContinueTour',
      location: { page: 'chat' },
      placement: 'auto',
      missingAnchor: 'center',
      scrollTargetAnchorId: 'chat-output',
      advance: { kind: 'next' },
      retreatTargetStepId: 'system-followup',
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.System },
    },
    {
      id: 'project-open-existing',
      anchorId: 'project-setup-open-folder',
      titleKey: 'tour.projectOpenExistingTitle',
      bodyKey: 'tour.projectOpenExistingBody',
      hintKey: 'tour.projectOpenExistingHint',
      location: { page: 'chat' },
      placement: 'top',
      missingAnchor: 'center',
      advance: { kind: 'event', event: 'project-bound' },
      allowSkipStep: true,
      retreatTargetStepId: 'chat-home',
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Project },
    },
    {
      id: 'project-surface-choice',
      titleKey: 'tour.projectSurfaceChoiceTitle',
      bodyKey: 'tour.projectSurfaceChoiceBody',
      hintKey: 'tour.projectSurfaceChoiceHint',
      content: 'project-surface-choice',
      retreatTargetStepId: 'project-open-existing',
      advance: { kind: 'anchor-click' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Project },
    },
    {
      id: 'project-topic',
      titleKey: 'tour.projectTopicTitle',
      bodyKey: 'tour.topicChoiceBody',
      content: 'topic-choice',
      topicChoices: NewUserProjectTopicChoices,
      topicChoiceWorkspace: WorkspaceSpaceKind.Project,
      advance: { kind: 'anchor-click' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Project },
    },
    ...buildNewUserComposerPreparationSteps('project', {
      location: { page: 'chat' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Project },
    }),
    {
      id: 'project-send',
      anchorId: 'chat-composer',
      titleKey: 'tour.topicSendTitle',
      bodyKey: 'tour.topicSendBody',
      hintKey: 'tour.topicSendHint',
      location: { page: 'chat' },
      placement: 'top',
      missingAnchor: 'center',
      advance: { kind: 'event', event: 'chat-turn-started' },
      allowSkipStep: true,
      retreatTargetStepId: 'project-model-menu-open',
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Project },
    },
    {
      id: 'project-output',
      anchorId: 'chat-output',
      titleKey: 'tour.chatOutputTitle',
      bodyKey: 'tour.chatOutputBody',
      hintKey: 'tour.chatOutputHint',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'center',
      scrollTargetAnchorId: 'chat-output',
      advance: { kind: 'event', event: 'chat-turn-completed' },
      allowSkipStep: true,
      retreatTargetStepId: 'project-topic',
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Project },
    },
    ...buildNewUserResponseDetailSteps('project', {
      location: { page: 'chat' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Project },
    }),
    {
      id: 'project-followup',
      titleKey: 'tour.chatFollowupTitle',
      bodyKey: 'tour.chatFollowupBody',
      hintKey: 'tour.chatFollowupHint',
      content: 'chat-followup-choice',
      followupTargetStepId: 'project-free-chat',
      followupNextStepId: 'workspace-spaces',
      retreatTargetStepId: 'project-topic',
      advance: { kind: 'anchor-click' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Project },
    },
    {
      id: 'project-free-chat',
      anchorId: 'chat-conversation',
      titleKey: 'tour.chatFreeConversationTitle',
      bodyKey: 'tour.chatFreeConversationBody',
      ctaKey: 'tour.chatContinueTour',
      location: { page: 'chat' },
      placement: 'auto',
      missingAnchor: 'center',
      scrollTargetAnchorId: 'chat-output',
      advance: { kind: 'next' },
      retreatTargetStepId: 'project-followup',
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Project },
    },
    {
      id: 'browser-topic',
      titleKey: 'tour.browserPageChoiceTitle',
      bodyKey: 'tour.browserPageChoiceBody',
      content: 'topic-choice',
      topicChoices: BrowserPageChoices,
      topicChoiceWorkspace: WorkspaceSpaceKind.Browser,
      retreatTargetStepId: 'chat-home',
      advance: { kind: 'anchor-click' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Browser },
    },
    {
      id: 'browser-browse-left',
      anchorId: 'browser-main-pane',
      titleKey: 'tour.browserBrowseLeftTitle',
      bodyKey: 'tour.browserBrowseLeftBody',
      ctaKey: 'tour.browserBrowseLeftCta',
      location: { page: 'chat' },
      placement: 'right',
      spotlightPadding: 0,
      missingAnchor: 'center',
      allowSkipStep: true,
      retreatTargetStepId: 'browser-topic',
      advance: { kind: 'next' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Browser },
    },
    {
      id: 'browser-ai-task',
      anchorId: 'chat-composer',
      titleKey: 'tour.browserAiTaskTitle',
      bodyKey: 'tour.browserAiTaskBody',
      ctaKey: 'tour.browserAiTaskCta',
      location: { page: 'chat' },
      placement: 'top',
      missingAnchor: 'center',
      demoDraftFromBrowserPageChoice: true,
      ensureBrowserSideChatOpen: true,
      lockComposerSend: true,
      retreatTargetStepId: 'browser-browse-left',
      advance: { kind: 'next' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Browser },
    },
    ...buildNewUserComposerPreparationSteps('browser', {
      location: { page: 'chat' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Browser },
    }),
    {
      id: 'browser-send',
      anchorId: 'chat-composer',
      titleKey: 'tour.topicSendTitle',
      bodyKey: 'tour.topicSendBody',
      hintKey: 'tour.topicSendHint',
      location: { page: 'chat' },
      placement: 'top',
      missingAnchor: 'center',
      advance: { kind: 'event', event: 'chat-turn-started' },
      allowSkipStep: true,
      retreatTargetStepId: 'browser-model-menu-open',
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Browser },
    },
    {
      id: 'browser-output',
      anchorId: 'browser-automation-stage',
      titleKey: 'tour.browserLiveDemoTitle',
      bodyKey: 'tour.browserLiveDemoBody',
      hintKey: 'tour.browserLiveDemoHint',
      location: { page: 'chat' },
      placement: 'auto',
      spotlightPadding: 0,
      missingAnchor: 'center',
      advance: { kind: 'event', event: 'chat-turn-completed' },
      allowSkipStep: true,
      ensureBrowserSideChatOpen: true,
      scrollTargetAnchorId: 'chat-output',
      retreatTargetStepId: 'browser-ai-task',
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Browser },
    },
    {
      id: 'browser-main-pane',
      anchorId: 'browser-main-pane',
      titleKey: 'tour.browserMainPaneTitle',
      bodyKey: 'tour.browserMainPaneBody',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'center',
      retreatTargetStepId: 'browser-topic',
      advance: { kind: 'next' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Browser },
    },
    {
      id: 'browser-toolbar',
      anchorId: 'browser-toolbar',
      titleKey: 'tour.browserToolbarTitle',
      bodyKey: 'tour.browserToolbarBody',
      location: { page: 'chat' },
      placement: 'bottom',
      missingAnchor: 'center',
      retreatTargetStepId: 'browser-main-pane',
      advance: { kind: 'next' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Browser },
    },
    {
      id: 'browser-element-picker',
      anchorId: 'browser-element-picker-button',
      titleKey: 'tour.browserElementPickerTitle',
      bodyKey: 'tour.browserElementPickerBody',
      hintKey: 'tour.browserElementPickerHint',
      location: { page: 'chat' },
      placement: 'bottom',
      missingAnchor: 'center',
      advance: { kind: 'anchor-click' },
      allowSkipStep: true,
      skipTargetStepId: 'browser-followup',
      retreatTargetStepId: 'browser-toolbar',
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Browser },
    },
    {
      id: 'browser-element-picker-page',
      anchorId: 'browser-main-pane',
      titleKey: 'tour.browserElementPickerPageTitle',
      bodyKey: 'tour.browserElementPickerPageBody',
      hintKey: 'tour.browserElementPickerPageHint',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'center',
      advance: { kind: 'event', event: 'browser-element-picker-finished' },
      allowSkipStep: true,
      skipTargetStepId: 'browser-followup',
      retreatTargetStepId: 'browser-element-picker',
      closeBrowserElementPickerOnAdvance: true,
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Browser },
    },
    {
      id: 'browser-element-selection',
      anchorId: 'chat-browser-element-selection',
      titleKey: 'tour.browserElementSelectionTitle',
      bodyKey: 'tour.browserElementSelectionBody',
      location: { page: 'chat' },
      placement: 'top',
      missingAnchor: 'skip',
      anchorTimeoutMs: 1200,
      advance: { kind: 'next' },
      retreatTargetStepId: 'browser-element-picker',
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Browser },
    },
    {
      id: 'browser-followup',
      titleKey: 'tour.chatFollowupTitle',
      bodyKey: 'tour.chatFollowupBody',
      hintKey: 'tour.chatFollowupHint',
      content: 'chat-followup-choice',
      followupTargetStepId: 'browser-free-chat',
      followupNextStepId: 'browser-layout-controls',
      retreatTargetStepId: 'browser-topic',
      advance: { kind: 'anchor-click' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Browser },
    },
    {
      id: 'browser-free-chat',
      anchorId: 'chat-conversation',
      titleKey: 'tour.chatFreeConversationTitle',
      bodyKey: 'tour.chatFreeConversationBody',
      ctaKey: 'tour.chatContinueTour',
      location: { page: 'chat' },
      placement: 'auto',
      missingAnchor: 'center',
      scrollTargetAnchorId: 'chat-output',
      advance: { kind: 'next' },
      retreatTargetStepId: 'browser-followup',
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Browser },
    },
    {
      id: 'browser-layout-controls',
      anchorId: 'browser-layout-controls',
      titleKey: 'tour.browserLayoutControlsTitle',
      bodyKey: 'tour.browserLayoutControlsBody',
      hintKey: 'tour.browserLayoutControlsHint',
      location: { page: 'chat' },
      placement: 'left',
      missingAnchor: 'center',
      advance: { kind: 'anchor-click' },
      allowSkipStep: true,
      retreatTargetStepId: 'browser-followup',
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Browser },
    },
    {
      id: 'workspace-spaces',
      anchorId: 'workspace-dock',
      titleKey: 'tour.workspaceSpacesTitle',
      bodyKey: 'tour.workspaceSpacesBody',
      ctaKey: 'tour.workspaceSpacesCta',
      location: { page: 'chat' },
      placement: 'bottom',
      missingAnchor: 'center',
      closeWorkspaceMenusOnAdvance: true,
      advance: { kind: 'next' },
    },
    {
      id: 'optional-office-menu-open',
      anchorId: 'chat-add-menu-trigger',
      titleKey: 'tour.composerAddOpenTitle',
      bodyKey: 'tour.composerAddOpenBody',
      hintKey: 'tour.composerAddOpenHint',
      location: { page: 'chat' },
      placement: 'top',
      missingAnchor: 'center',
      advance: { kind: 'event', event: 'composer-add-menu-opened' },
      allowSkipStep: true,
      optionalFeature: 'office',
    },
    {
      id: 'optional-office-plugins-open',
      anchorId: 'chat-add-menu-plugins',
      titleKey: 'tour.optionalPluginMenuTitle',
      bodyKey: 'tour.optionalPluginMenuBody',
      hintKey: 'tour.optionalPluginMenuHint',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'skip',
      anchorTimeoutMs: 800,
      advance: { kind: 'anchor-click' },
      allowSkipStep: true,
      retreatTargetStepId: 'optional-office-menu-open',
      optionalFeature: 'office',
    },
    {
      id: 'optional-office',
      anchorId: 'chat-plugin-office',
      titleKey: 'tour.optionalOfficeTitle',
      bodyKey: 'tour.optionalOfficeBody',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'skip',
      anchorTimeoutMs: 800,
      advance: { kind: 'next' },
      retreatTargetStepId: 'optional-office-plugins-open',
      closeComposerMenusOnAdvance: true,
      optionalFeature: 'office',
    },
    {
      id: 'optional-widget-menu-open',
      anchorId: 'chat-add-menu-trigger',
      titleKey: 'tour.composerAddOpenTitle',
      bodyKey: 'tour.composerAddOpenBody',
      hintKey: 'tour.composerAddOpenHint',
      location: { page: 'chat' },
      placement: 'top',
      missingAnchor: 'center',
      advance: { kind: 'event', event: 'composer-add-menu-opened' },
      allowSkipStep: true,
      optionalFeature: 'widget',
    },
    {
      id: 'optional-widget-plugins-open',
      anchorId: 'chat-add-menu-plugins',
      titleKey: 'tour.optionalPluginMenuTitle',
      bodyKey: 'tour.optionalPluginMenuBody',
      hintKey: 'tour.optionalPluginMenuHint',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'skip',
      anchorTimeoutMs: 800,
      advance: { kind: 'anchor-click' },
      allowSkipStep: true,
      retreatTargetStepId: 'optional-widget-menu-open',
      optionalFeature: 'widget',
    },
    {
      id: 'optional-widget',
      anchorId: 'chat-plugin-widget',
      titleKey: 'tour.optionalWidgetTitle',
      bodyKey: 'tour.optionalWidgetBody',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'skip',
      anchorTimeoutMs: 800,
      advance: { kind: 'next' },
      retreatTargetStepId: 'optional-widget-plugins-open',
      closeComposerMenusOnAdvance: true,
      optionalFeature: 'widget',
    },
    {
      id: 'optional-html-artifact-menu-open',
      anchorId: 'chat-add-menu-trigger',
      titleKey: 'tour.composerAddOpenTitle',
      bodyKey: 'tour.composerAddOpenBody',
      hintKey: 'tour.composerAddOpenHint',
      location: { page: 'chat' },
      placement: 'top',
      missingAnchor: 'center',
      advance: { kind: 'event', event: 'composer-add-menu-opened' },
      allowSkipStep: true,
      optionalFeature: 'html-artifact',
    },
    {
      id: 'optional-html-artifact',
      anchorId: 'chat-html-artifact-toggle',
      titleKey: 'tour.optionalHtmlArtifactTitle',
      bodyKey: 'tour.optionalHtmlArtifactBody',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'skip',
      anchorTimeoutMs: 800,
      advance: { kind: 'next' },
      retreatTargetStepId: 'optional-html-artifact-menu-open',
      closeComposerMenusOnAdvance: true,
      optionalFeature: 'html-artifact',
    },
    {
      id: 'sidebar-pages',
      anchorId: 'sidebar-nav',
      titleKey: 'tour.sidebarPagesTitle',
      bodyKey: 'tour.sidebarPagesBody',
      placement: 'right',
      advance: { kind: 'next' },
    },
    {
      id: 'optional-scheduled-tasks',
      anchorId: 'scheduled-task-options',
      titleKey: 'tour.optionalScheduledTasksTitle',
      bodyKey: 'tour.optionalScheduledTasksBody',
      location: { page: 'tasks' },
      placement: 'right',
      missingAnchor: 'center',
      advance: { kind: 'next' },
      optionalFeature: 'scheduled-tasks',
    },
    {
      id: 'optional-memory',
      anchorId: 'memory-settings-options',
      titleKey: 'tour.optionalMemoryTitle',
      bodyKey: 'tour.optionalMemoryBody',
      location: { page: 'settings', settingsTab: 'memory' },
      placement: 'left',
      missingAnchor: 'center',
      advance: { kind: 'next' },
      optionalFeature: 'memory',
    },
    {
      id: 'optional-skills',
      anchorId: 'skill-settings-options',
      titleKey: 'tour.optionalSkillsTitle',
      bodyKey: 'tour.optionalSkillsBody',
      location: { page: 'settings', settingsTab: 'skills' },
      placement: 'left',
      missingAnchor: 'center',
      advance: { kind: 'next' },
      optionalFeature: 'skills',
    },
    {
      id: 'optional-velaros-control-market-open',
      anchorId: 'skill-market-tab',
      titleKey: 'tour.optionalVelarOSControlMarketTitle',
      bodyKey: 'tour.optionalVelarOSControlMarketBody',
      hintKey: 'tour.optionalVelarOSControlMarketHint',
      location: { page: 'settings', settingsTab: 'skills' },
      placement: 'bottom',
      missingAnchor: 'center',
      advance: { kind: 'anchor-click' },
      allowSkipStep: true,
      optionalFeature: 'velaros-control',
    },
    {
      id: 'optional-velaros-control',
      anchorId: 'skill-card-velaros-control',
      titleKey: 'tour.optionalVelarOSControlTitle',
      bodyKey: 'tour.optionalVelarOSControlBody',
      location: { page: 'settings', settingsTab: 'skills' },
      placement: 'left',
      missingAnchor: 'skip',
      anchorTimeoutMs: 1500,
      advance: { kind: 'next' },
      retreatTargetStepId: 'optional-velaros-control-market-open',
      optionalFeature: 'velaros-control',
    },
    {
      id: 'plugin-marketplace-official',
      anchorId: 'plugin-marketplace-options',
      titleKey: 'tour.pluginMarketplaceOfficialTitle',
      bodyKey: 'tour.pluginMarketplaceOfficialBody',
      location: { page: 'settings', settingsTab: 'plugins' },
      placement: 'left',
      missingAnchor: 'center',
      advance: { kind: 'next' },
      when: (context) => context.officialAccount && context.featureAccess.pluginMarketplace,
    },
    {
      id: 'plugin-marketplace-regular',
      anchorId: 'plugin-marketplace-options',
      titleKey: 'tour.pluginMarketplaceRegularTitle',
      bodyKey: 'tour.pluginMarketplaceRegularBody',
      location: { page: 'settings', settingsTab: 'plugins' },
      placement: 'left',
      missingAnchor: 'center',
      advance: { kind: 'next' },
      when: (context) => !context.officialAccount && context.featureAccess.pluginMarketplace,
    },
    {
      id: 'model-deep',
      anchorId: 'model-provider-card',
      titleKey: 'tour.modelDeepTitle',
      bodyKey: 'tour.modelDeepBody',
      location: { page: 'settings', settingsTab: 'model', settingsFocus: 'provider' },
      placement: 'bottom',
      advance: { kind: 'next' },
    },
    {
      id: 'permission-mode',
      anchorId: 'settings-advanced-runtime',
      titleKey: 'tour.permissionTitle',
      bodyKey: 'tour.permissionBody',
      location: { page: 'settings', settingsTab: 'system' },
      placement: 'top',
      advance: { kind: 'next' },
      missingAnchor: 'center',
    },
    {
      id: 'finish-open-account',
      anchorId: 'sidebar-account',
      titleKey: 'tour.finishTitle',
      bodyKey: 'tour.finishBody',
      hintKey: 'tour.finishOpenAccountHint',
      placement: 'right',
      missingAnchor: 'center',
      advance: { kind: 'anchor-click' },
    },
    {
      id: 'finish',
      anchorId: 'sidebar-account-tour',
      titleKey: 'tour.skipRestartTitle',
      bodyKey: 'tour.skipRestartBody',
      ctaKey: 'tour.finishCta',
      placement: 'right',
      missingAnchor: 'center',
      retreatTargetStepId: 'finish-open-account',
      advance: { kind: 'next' },
    },
  ],
}
