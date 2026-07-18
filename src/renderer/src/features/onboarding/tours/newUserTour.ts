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
  OnboardingBrowserStartPageSubmittedEventName,
  OnboardingComposerAddMenuOpenedEventName,
  OnboardingComposerModelMenuOpenedEventName,
  OnboardingProjectBoundEventName,
  OnboardingSidebarDemoFolderArchivedEventName,
  OnboardingSidebarDemoFolderCreatedEventName,
  OnboardingSidebarDemoFolderRestoredEventName,
  OnboardingSidebarPageSelectedEventName,
  OnboardingWorkbenchCodeGraphDecisionEventName,
  OnboardingWorkspaceDemoSelectedEventName,
  readOnboardingProjectSelection,
  resetOnboardingInteractionState,
} from '@utils/onboarding/onboardingInteractionEvents'
import { rendererIpc } from '@/ipc'

import { resolveHookEventAfterSequence } from '../model/hookEventCursor'
import { goToTourStep, selectTourBranch } from '../model/tourController'
import type {
  TourDefinition,
  TourEligibilityContext,
  TourStepDefinition,
  TourTopicChoiceDefinition,
} from '../model/tourTypes'

const AirJellyPluginId = 'airjelly-injector'
let activeOnboardingSessionId: Nullable<string> = null

const WidgetPromptEnhancement = {
  feature: 'widget',
  instructionKey: 'tour.systemTopicWidgetPromptEnhancement',
} as const
const HtmlArtifactPromptEnhancement = {
  feature: 'html-artifact',
  instructionKey: 'tour.systemTopicHtmlArtifactPromptEnhancement',
} as const

const SystemTopicChoices = [
  {
    labelKey: 'tour.systemTopicFiles',
    promptKey: 'tour.systemTopicFilesPrompt',
    icon: 'folder',
    promptEnhancements: [WidgetPromptEnhancement, HtmlArtifactPromptEnhancement],
  },
  {
    labelKey: 'tour.systemTopicDocuments',
    promptKey: 'tour.systemTopicDocumentsPrompt',
    icon: 'file-text',
    promptEnhancements: [HtmlArtifactPromptEnhancement, WidgetPromptEnhancement],
  },
  {
    labelKey: 'tour.systemTopicPlan',
    promptKey: 'tour.systemTopicPlanPrompt',
    icon: 'list-checks',
    promptEnhancements: [WidgetPromptEnhancement, HtmlArtifactPromptEnhancement],
  },
  {
    labelKey: 'tour.systemTopicEmail',
    promptKey: 'tour.systemTopicEmailPrompt',
    icon: 'pencil',
    promptEnhancements: [HtmlArtifactPromptEnhancement, WidgetPromptEnhancement],
  },
] as const satisfies readonly TourTopicChoiceDefinition[]
export const NewUserExistingProjectTopicChoices = [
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
export const NewUserEmptyProjectTopicChoices = [
  {
    labelKey: 'tour.projectNewTopicGoal',
    promptKey: 'tour.projectNewTopicGoalPrompt',
    icon: 'pencil',
  },
  {
    labelKey: 'tour.projectNewTopicScaffold',
    promptKey: 'tour.projectNewTopicScaffoldPrompt',
    icon: 'tree',
  },
  {
    labelKey: 'tour.projectNewTopicReadme',
    promptKey: 'tour.projectNewTopicReadmePrompt',
    icon: 'file-text',
  },
  {
    labelKey: 'tour.projectNewTopicTooling',
    promptKey: 'tour.projectNewTopicToolingPrompt',
    icon: 'terminal',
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
  keepAddMenuOpenAfterOverview?: boolean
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
      closeComposerMenusOnAdvance: !options.keepAddMenuOpenAfterOverview,
      composerMenuLock: options.keepAddMenuOpenAfterOverview ? 'primary' : undefined,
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
      closeComposerMenusOnEnter: true,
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

/** 日常任务已打开一次“+”菜单；按开场勾选结果就地补充能力说明，不再绕到其他工作区。 */
function buildNewUserSystemComposerPreparationSteps(): TourStepDefinition[] {
  const runtimeBranch = { group: 'workspace-demo', value: WorkspaceSpaceKind.System }
  const preparationSteps = buildNewUserComposerPreparationSteps('system', {
    location: { page: 'chat' },
    runtimeBranch,
    keepAddMenuOpenAfterOverview: true,
  })

  return [
    ...preparationSteps.slice(0, 2),
    {
      id: 'system-plugin-menu-open',
      anchorId: 'chat-add-menu-plugins',
      titleKey: 'tour.optionalPluginMenuTitle',
      bodyKey: 'tour.optionalPluginMenuBody',
      hintKey: 'tour.optionalPluginMenuHint',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'skip',
      anchorTimeoutMs: 800,
      composerMenuLock: 'primary',
      advance: { kind: 'anchor-click' },
      allowSkipStep: true,
      skipTargetStepId: 'system-rendering-menu-open',
      retreatTargetStepId: 'system-add-menu-open',
      runtimeBranch,
      optionalFeature: 'office',
      lockComposerSend: true,
    },
    {
      id: 'system-office',
      anchorId: 'chat-plugin-office',
      titleKey: 'tour.optionalOfficeTitle',
      bodyKey: 'tour.optionalOfficeBody',
      ctaKey: 'tour.composerMenuDone',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'skip',
      anchorTimeoutMs: 800,
      composerMenuLock: 'plugins',
      advance: { kind: 'next' },
      retreatTargetStepId: 'system-add-menu-open',
      runtimeBranch,
      optionalFeature: 'office',
      lockComposerSend: true,
    },
    {
      id: 'system-rendering-menu-open',
      anchorId: 'chat-add-menu-rendering',
      titleKey: 'tour.optionalRenderingMenuTitle',
      bodyKey: 'tour.optionalRenderingMenuBody',
      hintKey: 'tour.optionalRenderingMenuHint',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'skip',
      anchorTimeoutMs: 800,
      composerMenuLock: 'primary',
      advance: { kind: 'anchor-click' },
      allowSkipStep: true,
      skipTargetStepId: 'system-model-menu-open',
      retreatTargetStepId: 'system-add-menu-open',
      runtimeBranch,
      optionalFeaturesAny: ['widget', 'html-artifact'],
      lockComposerSend: true,
    },
    {
      id: 'system-widget',
      anchorId: 'chat-rendering-widget',
      titleKey: 'tour.optionalWidgetTitle',
      bodyKey: 'tour.optionalWidgetBody',
      ctaKey: 'tour.composerMenuDone',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'skip',
      anchorTimeoutMs: 800,
      composerMenuLock: 'rendering',
      advance: { kind: 'next' },
      retreatTargetStepId: 'system-add-menu-open',
      runtimeBranch,
      optionalFeature: 'widget',
      lockComposerSend: true,
    },
    {
      id: 'system-html-artifact',
      anchorId: 'chat-rendering-html-artifact',
      titleKey: 'tour.optionalHtmlArtifactTitle',
      bodyKey: 'tour.optionalHtmlArtifactBody',
      ctaKey: 'tour.composerMenuDone',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'skip',
      anchorTimeoutMs: 800,
      composerMenuLock: 'rendering',
      advance: { kind: 'next' },
      retreatTargetStepId: 'system-add-menu-open',
      runtimeBranch,
      optionalFeature: 'html-artifact',
      lockComposerSend: true,
    },
    ...preparationSteps.slice(2),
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
  version: 39,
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
      const handleProjectBound = (): void => {
        const selection = readOnboardingProjectSelection()
        if (selection) selectTourBranch('project-source', selection.source)
        emit()
      }
      window.addEventListener(OnboardingProjectBoundEventName, handleProjectBound, { once: true })
      return () => window.removeEventListener(OnboardingProjectBoundEventName, handleProjectBound)
    },
    'workbench-codegraph-decided': (emit) => {
      window.addEventListener(OnboardingWorkbenchCodeGraphDecisionEventName, emit, { once: true })
      return () => window.removeEventListener(OnboardingWorkbenchCodeGraphDecisionEventName, emit)
    },
    'sidebar-demo-folder-created': (emit) => {
      window.addEventListener(OnboardingSidebarDemoFolderCreatedEventName, emit, { once: true })
      return () => window.removeEventListener(OnboardingSidebarDemoFolderCreatedEventName, emit)
    },
    'sidebar-demo-folder-archived': (emit) => {
      window.addEventListener(OnboardingSidebarDemoFolderArchivedEventName, emit, { once: true })
      return () => window.removeEventListener(OnboardingSidebarDemoFolderArchivedEventName, emit)
    },
    'sidebar-demo-folder-restored': (emit) => {
      window.addEventListener(OnboardingSidebarDemoFolderRestoredEventName, emit, { once: true })
      return () => window.removeEventListener(OnboardingSidebarDemoFolderRestoredEventName, emit)
    },
    'sidebar-page-selected': () => {
      const handlePageSelected = (event: Event): void => {
        if (!(event instanceof CustomEvent)) return
        const detail = event.detail as { page?: unknown }
        const targetStepId =
          detail.page === 'workbench'
            ? 'workbench-page-overview'
            : detail.page === 'tasks'
              ? 'tasks-page-overview'
              : detail.page === 'settings'
                ? 'settings-page-overview'
                : detail.page === 'chat'
                  ? 'sidebar-sessions-overview'
                  : null
        if (targetStepId) goToTourStep(targetStepId)
      }
      window.addEventListener(OnboardingSidebarPageSelectedEventName, handlePageSelected)
      return () =>
        window.removeEventListener(OnboardingSidebarPageSelectedEventName, handlePageSelected)
    },
    'browser-element-picker-finished': (emit) => {
      window.addEventListener(OnboardingBrowserElementPickerFinishedEventName, emit, { once: true })
      return () => window.removeEventListener(OnboardingBrowserElementPickerFinishedEventName, emit)
    },
    'browser-start-page-submitted': (emit) => {
      window.addEventListener(OnboardingBrowserStartPageSubmittedEventName, emit, { once: true })
      return () => window.removeEventListener(OnboardingBrowserStartPageSubmittedEventName, emit)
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
      id: 'theme-choice',
      titleKey: 'tour.themeChoiceTitle',
      bodyKey: 'tour.themeChoiceBody',
      content: 'theme-choice',
      ctaKey: 'tour.themeChoiceCta',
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
    ...buildNewUserSystemComposerPreparationSteps(),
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
      skipTargetStepId: 'sidebar-pages',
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
      skipTargetStepId: 'sidebar-pages',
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
      followupNextStepId: 'sidebar-pages',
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
      id: 'project-choose-folder',
      anchorId: 'project-setup-folder-actions',
      titleKey: 'tour.projectChooseFolderTitle',
      bodyKey: 'tour.projectChooseFolderBody',
      hintKey: 'tour.projectChooseFolderHint',
      location: { page: 'chat' },
      placement: 'top',
      missingAnchor: 'center',
      advance: { kind: 'event', event: 'project-bound' },
      allowSkipStep: true,
      skipTargetStepId: 'sidebar-pages',
      retreatTargetStepId: 'chat-home',
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Project },
    },
    {
      id: 'project-surface-choice',
      titleKey: 'tour.projectSurfaceChoiceTitle',
      bodyKey: 'tour.projectSurfaceChoiceBody',
      hintKey: 'tour.projectSurfaceChoiceHint',
      content: 'project-surface-choice',
      retreatTargetStepId: 'project-choose-folder',
      advance: { kind: 'anchor-click' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Project },
    },
    {
      id: 'project-topic',
      titleKey: 'tour.projectTopicTitle',
      bodyKey: 'tour.topicChoiceBody',
      content: 'topic-choice',
      topicChoices: NewUserExistingProjectTopicChoices,
      topicChoiceVariants: [
        {
          branch: { group: 'project-source', value: 'new' },
          topicChoices: NewUserEmptyProjectTopicChoices,
        },
      ],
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
      skipTargetStepId: 'sidebar-pages',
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
      skipTargetStepId: 'sidebar-pages',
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
      followupNextStepId: 'sidebar-pages',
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
      anchorId: 'browser-start-search',
      titleKey: 'tour.browserBrowseLeftTitle',
      bodyKey: 'tour.browserBrowseLeftBody',
      hintKey: 'tour.browserBrowseLeftHint',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'center',
      allowSkipStep: true,
      skipTargetStepId: 'browser-toolbar',
      retreatTargetStepId: 'browser-topic',
      advance: { kind: 'event', event: 'browser-start-page-submitted' },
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
      retreatTargetStepId: 'browser-browse-left',
      advance: { kind: 'next' },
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
      retreatTargetStepId: 'browser-toolbar',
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
      skipTargetStepId: 'browser-ai-task',
      retreatTargetStepId: 'browser-main-pane',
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
      skipTargetStepId: 'browser-ai-task',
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
      retreatTargetStepId: 'browser-toolbar',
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
      skipTargetStepId: 'browser-layout-controls',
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
      skipTargetStepId: 'browser-layout-controls',
      ensureBrowserSideChatOpen: true,
      scrollTargetAnchorId: 'chat-output',
      retreatTargetStepId: 'browser-ai-task',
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
      skipTargetStepId: 'sidebar-pages',
      retreatTargetStepId: 'browser-followup',
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Browser },
    },
    {
      id: 'sidebar-pages',
      anchorId: 'sidebar-nav',
      titleKey: 'tour.sidebarPagesTitle',
      bodyKey: 'tour.sidebarPagesBody',
      ctaKey: 'tour.sidebarPagesCta',
      placement: 'right',
      showAdvanceButton: true,
      advanceTargetStepId: 'sidebar-sessions-overview',
      advance: { kind: 'event', event: 'sidebar-page-selected' },
    },
    // 页面教学是三个独立板块。用户在上一步点击哪个侧栏入口，就直接跳入哪个板块；
    // 每个板块结束后回到 sidebar-pages，可继续选择其他页面或进入下方会话栏。
    {
      id: 'workbench-page-overview',
      anchorId: 'workbench-project-manager',
      titleKey: 'tour.workbenchPageTitle',
      bodyKey: 'tour.workbenchPageBody',
      location: { page: 'workbench' },
      placement: 'left',
      missingAnchor: 'center',
      retreatTargetStepId: 'sidebar-pages',
      advance: { kind: 'next' },
    },
    {
      id: 'workbench-project-actions',
      anchorId: 'workbench-project-actions',
      titleKey: 'tour.workbenchProjectActionsTitle',
      bodyKey: 'tour.workbenchProjectActionsBody',
      location: { page: 'workbench' },
      placement: 'bottom',
      missingAnchor: 'center',
      retreatTargetStepId: 'workbench-page-overview',
      advance: { kind: 'next' },
    },
    {
      id: 'workbench-project-list',
      anchorId: 'workbench-project-list',
      titleKey: 'tour.workbenchProjectListTitle',
      bodyKey: 'tour.workbenchProjectListBody',
      ctaKey: 'tour.returnToPageNavigation',
      location: { page: 'workbench' },
      placement: 'left',
      missingAnchor: 'center',
      retreatTargetStepId: 'workbench-project-actions',
      advanceTargetStepId: 'sidebar-pages',
      advance: { kind: 'next' },
    },
    {
      id: 'tasks-page-overview',
      anchorId: 'scheduled-task-options',
      titleKey: 'tour.tasksPageTitle',
      bodyKey: 'tour.tasksPageBody',
      location: { page: 'tasks' },
      placement: 'right',
      missingAnchor: 'center',
      retreatTargetStepId: 'sidebar-pages',
      advance: { kind: 'next' },
    },
    {
      id: 'tasks-create',
      anchorId: 'scheduled-task-create',
      titleKey: 'tour.tasksCreateTitle',
      bodyKey: 'tour.tasksCreateBody',
      location: { page: 'tasks' },
      placement: 'left',
      missingAnchor: 'center',
      retreatTargetStepId: 'tasks-page-overview',
      advance: { kind: 'next' },
    },
    {
      id: 'tasks-manage',
      anchorId: 'scheduled-task-list',
      titleKey: 'tour.tasksManageTitle',
      bodyKey: 'tour.tasksManageBody',
      location: { page: 'tasks' },
      placement: 'right',
      missingAnchor: 'center',
      retreatTargetStepId: 'tasks-create',
      advance: { kind: 'next' },
    },
    {
      id: 'tasks-background',
      anchorId: 'background-task-list',
      titleKey: 'tour.tasksBackgroundTitle',
      bodyKey: 'tour.tasksBackgroundBody',
      ctaKey: 'tour.returnToPageNavigation',
      location: { page: 'tasks' },
      placement: 'right',
      missingAnchor: 'center',
      retreatTargetStepId: 'tasks-manage',
      advanceTargetStepId: 'sidebar-pages',
      advance: { kind: 'next' },
    },
    {
      id: 'settings-page-overview',
      anchorId: 'settings-navigation',
      titleKey: 'tour.settingsPageTitle',
      bodyKey: 'tour.settingsPageBody',
      location: { page: 'settings' },
      placement: 'bottom',
      missingAnchor: 'center',
      retreatTargetStepId: 'sidebar-pages',
      advance: { kind: 'next' },
    },
    {
      id: 'model-deep',
      anchorId: 'model-provider-card',
      titleKey: 'tour.modelDeepTitle',
      bodyKey: 'tour.modelDeepBody',
      location: { page: 'settings', settingsTab: 'model', settingsFocus: 'provider' },
      placement: 'bottom',
      retreatTargetStepId: 'settings-page-overview',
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
      retreatTargetStepId: 'model-deep',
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
      skipTargetStepId: 'plugin-marketplace-official',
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
    // 插件市场是设置板块的最后一个功能页；结束后统一回到侧栏页面导航。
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
      id: 'settings-section-finish',
      titleKey: 'tour.settingsFinishTitle',
      bodyKey: 'tour.settingsFinishBody',
      ctaKey: 'tour.returnToPageNavigation',
      retreatTargetStepId: 'settings-page-overview',
      advanceTargetStepId: 'sidebar-pages',
      advance: { kind: 'next' },
    },
    {
      id: 'sidebar-sessions-overview',
      anchorId: 'sidebar-session-overview',
      titleKey: 'tour.sidebarSessionsOverviewTitle',
      bodyKey: 'tour.sidebarSessionsOverviewBody',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'center',
      advance: { kind: 'next' },
      retreatTargetStepId: 'sidebar-pages',
    },
    {
      id: 'sidebar-session-new-folder',
      anchorId: 'sidebar-session-new-folder',
      titleKey: 'tour.sidebarSessionNewFolderTitle',
      bodyKey: 'tour.sidebarSessionNewFolderBody',
      hintKey: 'tour.sidebarSessionNewFolderHint',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'center',
      advance: { kind: 'event', event: 'sidebar-demo-folder-created' },
      allowSkipStep: true,
      skipTargetStepId: 'sidebar-session-search',
      retreatTargetStepId: 'sidebar-sessions-overview',
    },
    {
      id: 'sidebar-workspaces',
      anchorId: 'sidebar-workspace-list',
      titleKey: 'tour.sidebarWorkspacesTitle',
      bodyKey: 'tour.sidebarWorkspacesBody',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'center',
      advance: { kind: 'next' },
      retreatTargetStepId: 'sidebar-session-new-folder',
    },
    {
      id: 'workspace-folder-add',
      anchorId: 'sidebar-demo-folder-add',
      titleKey: 'tour.workspaceFolderAddTitle',
      bodyKey: 'tour.workspaceFolderAddBody',
      hintKey: 'tour.workspaceFolderAddHint',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'center',
      anchorTimeoutMs: 1500,
      advance: { kind: 'anchor-click' },
      allowSkipStep: true,
      skipTargetStepId: 'sidebar-folder-archive',
      retreatTargetStepId: 'sidebar-workspaces',
    },
    {
      id: 'workspace-pick',
      anchorId: 'sidebar-folder-add-menu',
      titleKey: 'tour.workspacePickTitle',
      bodyKey: 'tour.workspacePickBody',
      hintKey: 'tour.workspacePickHint',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'center',
      anchorTimeoutMs: 1500,
      advance: { kind: 'anchor-click' },
      allowSkipStep: true,
      skipTargetStepId: 'sidebar-folder-archive',
      retreatTargetStepId: 'workspace-folder-add',
    },
    {
      id: 'sidebar-folder-archive',
      anchorId: 'sidebar-folder-archive',
      titleKey: 'tour.sidebarFolderArchiveTitle',
      bodyKey: 'tour.sidebarFolderArchiveBody',
      hintKey: 'tour.sidebarFolderArchiveHint',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'center',
      anchorTimeoutMs: 1500,
      advance: { kind: 'anchor-click' },
      allowSkipStep: true,
      skipTargetStepId: 'sidebar-session-search',
      retreatTargetStepId: 'workspace-folder-add',
    },
    {
      id: 'sidebar-folder-archive-confirm',
      anchorId: 'sidebar-folder-archive-confirm',
      titleKey: 'tour.sidebarFolderArchiveConfirmTitle',
      bodyKey: 'tour.sidebarFolderArchiveConfirmBody',
      hintKey: 'tour.sidebarFolderArchiveConfirmHint',
      location: { page: 'chat' },
      placement: 'top',
      missingAnchor: 'center',
      anchorTimeoutMs: 1500,
      advance: { kind: 'event', event: 'sidebar-demo-folder-archived' },
      allowSkipStep: true,
      skipTargetStepId: 'sidebar-session-search',
      retreatTargetStepId: 'sidebar-folder-archive',
    },
    {
      id: 'sidebar-archive-account',
      anchorId: 'sidebar-account',
      titleKey: 'tour.sidebarArchiveAccountTitle',
      bodyKey: 'tour.sidebarArchiveAccountBody',
      hintKey: 'tour.sidebarArchiveAccountHint',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'center',
      advance: { kind: 'anchor-click' },
      allowSkipStep: true,
      skipTargetStepId: 'sidebar-session-search',
      retreatTargetStepId: 'sidebar-pages',
    },
    {
      id: 'sidebar-archive-entry',
      anchorId: 'sidebar-account-archive',
      titleKey: 'tour.sidebarArchiveEntryTitle',
      bodyKey: 'tour.sidebarArchiveEntryBody',
      hintKey: 'tour.sidebarArchiveEntryHint',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'center',
      anchorTimeoutMs: 1500,
      advance: { kind: 'anchor-click' },
      allowSkipStep: true,
      skipTargetStepId: 'sidebar-session-search',
      retreatTargetStepId: 'sidebar-archive-account',
    },
    {
      id: 'archive-demo-session',
      anchorId: 'archive-demo-session',
      titleKey: 'tour.archiveDemoSessionTitle',
      bodyKey: 'tour.archiveDemoSessionBody',
      location: { page: 'archive' },
      placement: 'left',
      missingAnchor: 'center',
      anchorTimeoutMs: 2000,
      advance: { kind: 'next' },
      allowSkipStep: true,
      skipTargetStepId: 'sidebar-session-search',
      retreatTargetStepId: 'sidebar-archive-account',
    },
    {
      id: 'archive-demo-restore',
      anchorId: 'archive-demo-restore',
      titleKey: 'tour.archiveDemoRestoreTitle',
      bodyKey: 'tour.archiveDemoRestoreBody',
      hintKey: 'tour.archiveDemoRestoreHint',
      location: { page: 'archive' },
      placement: 'left',
      missingAnchor: 'center',
      anchorTimeoutMs: 1500,
      advance: { kind: 'event', event: 'sidebar-demo-folder-restored' },
      allowSkipStep: true,
      skipTargetStepId: 'sidebar-session-search',
      retreatTargetStepId: 'archive-demo-session',
    },
    {
      id: 'sidebar-session-search',
      anchorId: 'sidebar-session-search',
      titleKey: 'tour.sidebarSessionSearchTitle',
      bodyKey: 'tour.sidebarSessionSearchBody',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'center',
      advance: { kind: 'anchor-click' },
      allowSkipStep: true,
      skipTargetStepId: 'workspace-spaces',
      retreatTargetStepId: 'sidebar-pages',
    },
    {
      id: 'sidebar-session-search-panel',
      anchorId: 'sidebar-session-search-panel',
      titleKey: 'tour.sidebarSessionSearchPanelTitle',
      bodyKey: 'tour.sidebarSessionSearchPanelBody',
      location: { page: 'chat' },
      placement: 'left',
      missingAnchor: 'center',
      anchorTimeoutMs: 2000,
      closeSidebarSessionSearchOnExit: true,
      advance: { kind: 'next' },
      retreatTargetStepId: 'sidebar-session-search',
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
      retreatTargetStepId: 'sidebar-session-search',
      advance: { kind: 'next' },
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
      ctaKey: 'tour.meetPetCta',
      placement: 'right',
      missingAnchor: 'center',
      retreatTargetStepId: 'finish-open-account',
      advance: { kind: 'next' },
    },
    {
      id: 'pet-dismiss-help',
      titleKey: 'tour.petDismissHelpTitle',
      bodyKey: 'tour.petDismissHelpBody',
      ctaKey: 'tour.finishCta',
      retreatTargetStepId: 'finish',
      advance: { kind: 'next' },
    },
  ],
}
