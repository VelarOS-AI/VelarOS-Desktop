/**
 * 新用户功能引导（v10，偏好与决策驱动版）：
 * 欢迎 → 官方成员专属 AirJelly 推荐与插件市场说明（普通用户后置说明市场）
 * → 聊天讲解 → 三工作区三选一 → 选择感兴趣的话题 →
 * 亲手发送 → 聚光输出区等完整回答 → 决定继续追问或进入下一步 → 通用设置 → 收尾。
 *
 * 内容改动只动这个文件（步骤/文案 key/条件/事件源）；引擎与 UI 不感知具体步骤。
 * 大改内容时把 version +1，让老完成记录失效重新展示。
 */
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import { TimerScope } from '@velaros/core/utils/TimerScope'

import {
  OnboardingBrowserNavigationSubmittedEventName,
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
    labelKey: 'tour.topicMultiAgent',
    promptKey: 'tour.systemTopicMultiAgentPrompt',
    icon: 'multi-agent',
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
    labelKey: 'tour.topicMultiAgent',
    promptKey: 'tour.projectTopicMultiAgentPrompt',
    icon: 'multi-agent',
  },
] as const
const BrowserTopicChoices = [
  {
    labelKey: 'tour.browserTopicNews',
    promptKey: 'tour.browserTopicNewsPrompt',
    icon: 'news',
  },
  {
    labelKey: 'tour.browserTopicLearn',
    promptKey: 'tour.browserTopicLearnPrompt',
    icon: 'book',
  },
  {
    labelKey: 'tour.browserTopicCompare',
    promptKey: 'tour.browserTopicComparePrompt',
    icon: 'compare',
  },
  {
    labelKey: 'tour.topicMultiAgent',
    promptKey: 'tour.browserTopicMultiAgentPrompt',
    icon: 'multi-agent',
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
  }

  return [
    {
      id: `${idPrefix}-add-menu-open`,
      anchorId: 'chat-add-menu-trigger',
      titleKey: 'tour.composerAddOpenTitle',
      bodyKey: 'tour.composerAddOpenBody',
      hintKey: 'tour.composerAddOpenHint',
      placement: 'top',
      advance: { kind: 'anchor-click' },
      allowSkipStep: true,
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
      anchorTimeoutMs: 1500,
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
      advance: { kind: 'anchor-click' },
      allowSkipStep: true,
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
      anchorTimeoutMs: 1500,
      advance: { kind: 'next' },
      ...shared,
    },
  ]
}

/** 回答结束后按真实内容选讲：多 Agent 面板与文件/网页链接不存在就快速跳过。 */
export function buildNewUserResponseDetailSteps(
  idPrefix: string,
  options: ComposerTourStepOptions = {}
): TourStepDefinition[] {
  const shared = {
    location: options.location,
    runtimeBranch: options.runtimeBranch,
    missingAnchor: 'skip' as const,
    anchorTimeoutMs: 1200,
  }

  return [
    {
      id: `${idPrefix}-worker-threads`,
      anchorId: 'chat-worker-threads',
      titleKey: 'tour.workerThreadsTitle',
      bodyKey: 'tour.workerThreadsBody',
      placement: 'right',
      advance: { kind: 'next' },
      retreatTargetStepId: `${idPrefix}-topic`,
      ...shared,
    },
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
  version: 10,
  onStart: resetNewUserTourRuntime,
  eventSources: {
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
        const space = (event.detail as { space?: unknown })?.space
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
    'browser-navigation-submitted': (emit) => {
      window.addEventListener(OnboardingBrowserNavigationSubmittedEventName, emit, { once: true })
      return () => window.removeEventListener(OnboardingBrowserNavigationSubmittedEventName, emit)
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
      id: 'chat-home',
      anchorId: 'sidebar-nav-chat',
      titleKey: 'tour.chatHomeTitle',
      bodyKey: 'tour.chatHomeBody',
      location: { page: 'chat' },
      placement: 'right',
      advance: { kind: 'next' },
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
    },
    {
      id: 'workspace-folder-add',
      anchorId: 'sidebar-folder-add',
      titleKey: 'tour.workspaceFolderAddTitle',
      bodyKey: 'tour.workspaceFolderAddBody',
      hintKey: 'tour.workspaceFolderAddHint',
      location: { page: 'chat' },
      placement: 'right',
      missingAnchor: 'center',
      advance: { kind: 'anchor-click' },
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
      advance: { kind: 'event', event: 'workspace-demo-selected' },
    },
    {
      id: 'system-topic',
      titleKey: 'tour.systemTopicTitle',
      bodyKey: 'tour.topicChoiceBody',
      content: 'topic-choice',
      topicChoices: SystemTopicChoices,
      topicChoiceWorkspace: WorkspaceSpaceKind.System,
      retreatTargetStepId: 'workspace-folder-add',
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
      followupTargetStepId: 'system-topic',
      retreatTargetStepId: 'system-topic',
      advance: { kind: 'anchor-click' },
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
      retreatTargetStepId: 'workspace-folder-add',
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Project },
    },
    {
      id: 'project-surface-choice',
      titleKey: 'tour.projectSurfaceChoiceTitle',
      bodyKey: 'tour.projectSurfaceChoiceBody',
      hintKey: 'tour.projectSurfaceChoiceHint',
      content: 'project-surface-choice',
      retreatTargetStepId: 'workspace-folder-add',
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
      followupTargetStepId: 'project-topic',
      retreatTargetStepId: 'project-topic',
      advance: { kind: 'anchor-click' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Project },
    },
    {
      id: 'browser-topic',
      titleKey: 'tour.browserTopicTitle',
      bodyKey: 'tour.topicChoiceBody',
      content: 'topic-choice',
      topicChoices: BrowserTopicChoices,
      topicChoiceWorkspace: WorkspaceSpaceKind.Browser,
      retreatTargetStepId: 'workspace-folder-add',
      advance: { kind: 'anchor-click' },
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
      anchorId: 'chat-output',
      titleKey: 'tour.chatOutputTitle',
      bodyKey: 'tour.chatOutputBody',
      hintKey: 'tour.chatOutputHint',
      location: { page: 'chat' },
      placement: 'left',
      missingAnchor: 'center',
      advance: { kind: 'event', event: 'chat-turn-completed' },
      allowSkipStep: true,
      retreatTargetStepId: 'browser-topic',
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Browser },
    },
    ...buildNewUserResponseDetailSteps('browser', {
      location: { page: 'chat' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Browser },
    }),
    {
      id: 'browser-followup',
      titleKey: 'tour.chatFollowupTitle',
      bodyKey: 'tour.chatFollowupBody',
      hintKey: 'tour.chatFollowupHint',
      content: 'chat-followup-choice',
      followupTargetStepId: 'browser-topic',
      retreatTargetStepId: 'browser-topic',
      advance: { kind: 'anchor-click' },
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
      advance: { kind: 'next' },
      runtimeBranch: { group: 'workspace-demo', value: WorkspaceSpaceKind.Browser },
    },
    {
      id: 'browser-address',
      anchorId: 'browser-address',
      titleKey: 'tour.browserAddressTitle',
      bodyKey: 'tour.browserAddressBody',
      hintKey: 'tour.browserAddressHint',
      location: { page: 'chat' },
      placement: 'bottom',
      missingAnchor: 'center',
      advance: { kind: 'event', event: 'browser-navigation-submitted' },
      allowSkipStep: true,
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
      id: 'optional-office',
      anchorId: 'chat-add-menu-trigger',
      titleKey: 'tour.optionalOfficeTitle',
      bodyKey: 'tour.optionalOfficeBody',
      location: { page: 'chat' },
      placement: 'top',
      missingAnchor: 'center',
      advance: { kind: 'next' },
      optionalFeature: 'office',
    },
    {
      id: 'optional-widget',
      anchorId: 'chat-add-menu-trigger',
      titleKey: 'tour.optionalWidgetTitle',
      bodyKey: 'tour.optionalWidgetBody',
      location: { page: 'chat' },
      placement: 'top',
      missingAnchor: 'center',
      advance: { kind: 'next' },
      optionalFeature: 'widget',
    },
    {
      id: 'optional-html-artifact',
      anchorId: 'chat-add-menu-trigger',
      titleKey: 'tour.optionalHtmlArtifactTitle',
      bodyKey: 'tour.optionalHtmlArtifactBody',
      location: { page: 'chat' },
      placement: 'top',
      missingAnchor: 'center',
      advance: { kind: 'next' },
      optionalFeature: 'html-artifact',
    },
    {
      id: 'optional-multi-agent',
      anchorId: 'chat-composer',
      titleKey: 'tour.optionalMultiAgentTitle',
      bodyKey: 'tour.optionalMultiAgentBody',
      location: { page: 'chat' },
      placement: 'top',
      missingAnchor: 'center',
      advance: { kind: 'next' },
      optionalFeature: 'multi-agent',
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
      id: 'finish',
      titleKey: 'tour.finishTitle',
      bodyKey: 'tour.finishBody',
      ctaKey: 'tour.finishCta',
      advance: { kind: 'next' },
    },
  ],
}
