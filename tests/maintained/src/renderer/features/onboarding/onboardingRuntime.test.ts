import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import { unionSpotlightRects } from '../../../../../../apps/desktop/src/renderer/src/features/onboarding/model/bubbleGeometry'
import { resolveHookEventAfterSequence } from '../../../../../../apps/desktop/src/renderer/src/features/onboarding/model/hookEventCursor'
import {
  selectCurrentAssistantResultLink,
  selectTourScrollTargetElement,
} from '../../../../../../apps/desktop/src/renderer/src/features/onboarding/model/tourAnchors'
import type { OnboardingOptionalFeature } from '../../../../../../apps/desktop/src/renderer/src/features/onboarding/model/onboardingOptionalFeatures'
import {
  activateTourVoiceGuidance,
  clearTourStartRequest,
  goToTourStep,
  requestTourStart,
  retreatTour,
  selectTourBranch,
  selectTourOptionalFeatures,
  skipTourStep,
  shouldAutoStartTour,
  startTour,
  tourStore,
} from '../../../../../../apps/desktop/src/renderer/src/features/onboarding/model/tourController'
import {
  hasTourBeenShown,
  markTourShown,
  resetTourProgress,
} from '../../../../../../apps/desktop/src/renderer/src/features/onboarding/model/tourProgressStore'
import {
  resolveTourTopicChoices,
  resolveTourTopicPromptEnhancement,
} from '../../../../../../apps/desktop/src/renderer/src/features/onboarding/model/tourTopicPrompt'
import type {
  TourDefinition,
  TourStepDefinition,
} from '../../../../../../apps/desktop/src/renderer/src/features/onboarding/model/tourTypes'
import {
  normalizeTourDisplayName,
  resolveTourWelcomeTitle,
} from '../../../../../../apps/desktop/src/renderer/src/features/onboarding/model/tourWelcome'
import { buildWorkbenchTourSteps } from '../../../../../../apps/desktop/src/renderer/src/features/onboarding/model/workbenchTourSteps'
import { createDesktopUpdateTour } from '../../../../../../apps/desktop/src/renderer/src/features/onboarding/tours/desktopUpdateTour'
import { NewUserTour } from '../../../../../../apps/desktop/src/renderer/src/features/onboarding/tours/newUserTour'
import {
  getWorkbenchProjectAiIndexDecision,
  suppressWorkbenchProjectAiIndexPromptForRootPath,
} from '../../../../../../src/renderer/src/features/workbench/models/project/workbenchProjectAiIndexDecision'
import {
  ActivateChatPromptFeatureEventName,
  claimChatPromptFeatureActivation,
  requestActivateChatPromptFeature,
} from '../../../../../../apps/desktop/src/renderer/src/utils/chat/chatPromptFeatureActivation.utils'
import {
  consumeOnboardingBrowserStartPageDraft,
  dispatchOnboardingBrowserPageChoiceSelected,
  dispatchOnboardingBrowserStartPageSubmitted,
  dispatchOnboardingProjectBound,
  dispatchOnboardingSidebarDemoFolderArchived,
  dispatchOnboardingSidebarDemoFolderCreated,
  dispatchOnboardingSidebarDemoFolderRestored,
  dispatchOnboardingSidebarPageSelected,
  dispatchOnboardingWorkspaceDemoSelected,
  OnboardingBrowserStartPageSubmittedEventName,
  OnboardingSidebarDemoFolderArchivedEventName,
  OnboardingSidebarDemoFolderRestoredEventName,
  OnboardingSidebarPageSelectedEventName,
  OnboardingWorkspaceDemoSelectedEventName,
  readOnboardingBrowserPageChoice,
  readOnboardingProjectSelection,
  readOnboardingSidebarDemoFolderId,
  resetOnboardingInteractionState,
} from '../../../../../../apps/desktop/src/renderer/src/utils/onboarding/onboardingInteractionEvents'

const steps: readonly TourStepDefinition[] = [
  {
    id: 'topic',
    titleKey: 'tour.next',
    bodyKey: 'tour.waitingHint',
    advance: { kind: 'next' },
  },
  {
    id: 'model-menu-open',
    titleKey: 'tour.next',
    bodyKey: 'tour.waitingHint',
    advance: { kind: 'anchor-click' },
  },
  {
    id: 'model-menu',
    titleKey: 'tour.next',
    bodyKey: 'tour.waitingHint',
    advance: { kind: 'next' },
  },
  {
    id: 'send',
    titleKey: 'tour.next',
    bodyKey: 'tour.waitingHint',
    retreatTargetStepId: 'model-menu-open',
    advance: { kind: 'event', event: 'chat-turn-started' },
  },
]

const tour: TourDefinition = {
  id: 'onboarding-runtime-test',
  version: 1,
  steps,
}

class MemoryStorage implements Storage {
  readonly #values = new Map<string, string>()

  public get length(): number {
    return this.#values.size
  }

  public clear(): void {
    this.#values.clear()
  }

  public getItem(key: string): string | null {
    return this.#values.get(key) ?? null
  }

  public key(index: number): string | null {
    return [...this.#values.keys()][index] ?? null
  }

  public removeItem(key: string): void {
    this.#values.delete(key)
  }

  public setItem(key: string, value: string): void {
    this.#values.set(key, value)
  }
}

function withTestWindow(run: () => void): void {
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'window')
  const eventTarget = new EventTarget()
  const testWindow = {
    localStorage: new MemoryStorage(),
    addEventListener: eventTarget.addEventListener.bind(eventTarget),
    removeEventListener: eventTarget.removeEventListener.bind(eventTarget),
    dispatchEvent: eventTarget.dispatchEvent.bind(eventTarget),
  }
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: testWindow,
  })
  try {
    run()
  } finally {
    if (previous) Object.defineProperty(globalThis, 'window', previous)
    else Reflect.deleteProperty(globalThis, 'window')
  }
}

function resetTourStore(): void {
  tourStore.setState({
    status: 'idle',
    guidanceMode: 'manual',
    tour: null,
    steps: [],
    sourceSteps: [],
    branchSelections: {},
    optionalFeatures: null,
    stepIndex: 0,
    requestedTourId: null,
    requestedGuidanceMode: 'manual',
  })
}

void describe('onboarding runtime', () => {
  void test('keeps the exclusive hook cursor on the last allocated sequence', () => {
    assert.equal(resolveHookEventAfterSequence(42), 41)
    assert.equal(resolveHookEventAfterSequence(1), 0)
    assert.equal(resolveHookEventAfterSequence(Number.NaN), 0)
  })

  void test('measures a display-contents anchor from its rendered child controls', () => {
    assert.deepEqual(
      unionSpotlightRects([
        { top: 0, left: 0, width: 0, height: 0 },
        { top: 12, left: 900, width: 32, height: 32 },
        { top: 12, left: 940, width: 32, height: 32 },
        { top: 12, left: 980, width: 32, height: 32 },
      ]),
      { top: 12, left: 900, width: 112, height: 32 }
    )
  })

  void test('routes tour wheel scrolling to the latest rendered overflowing chat output', () => {
    const createElement = ({
      rendered,
      scrollHeight,
      clientHeight,
    }: {
      rendered: boolean
      scrollHeight: number
      clientHeight: number
    }): HTMLElement =>
      ({
        clientHeight,
        clientWidth: 320,
        scrollHeight,
        scrollWidth: 320,
        getBoundingClientRect: () => ({
          width: rendered ? 320 : 0,
          height: rendered ? clientHeight : 0,
        }),
        querySelectorAll: () => [],
      }) as unknown as HTMLElement

    const staleOutput = createElement({ rendered: true, scrollHeight: 800, clientHeight: 400 })
    const currentOutput = createElement({ rendered: true, scrollHeight: 1200, clientHeight: 500 })

    assert.equal(selectTourScrollTargetElement([staleOutput, currentOutput]), currentOutput)
  })

  void test('teaches only links in the current output latest assistant answer', () => {
    const renderedRect = { width: 320, height: 80 }
    const hiddenRect = { width: 0, height: 0 }
    const createLink = (rendered = true): HTMLElement =>
      ({
        getBoundingClientRect: () => (rendered ? renderedRect : hiddenRect),
        querySelectorAll: () => [],
      }) as unknown as HTMLElement
    const createMessage = (links: readonly HTMLElement[]): HTMLElement =>
      ({
        getBoundingClientRect: () => renderedRect,
        querySelectorAll: (selector: string) =>
          selector === '[data-tour-id="chat-result-link"]' ? links : [],
      }) as unknown as HTMLElement
    const createOutput = (messages: readonly HTMLElement[]): HTMLElement =>
      ({
        getBoundingClientRect: () => renderedRect,
        querySelectorAll: (selector: string) =>
          selector === '[data-message-role="assistant"]' ? messages : [],
      }) as unknown as HTMLElement

    const historicalLink = createLink()
    const currentLink = createLink()
    const staleOutput = createOutput([createMessage([historicalLink])])
    const currentOutputWithoutLink = createOutput([createMessage([])])
    const currentOutputWithLink = createOutput([createMessage([]), createMessage([currentLink])])

    assert.equal(selectCurrentAssistantResultLink([staleOutput, currentOutputWithoutLink]), null)
    assert.equal(
      selectCurrentAssistantResultLink([staleOutput, currentOutputWithLink]),
      currentLink
    )
  })

  void test('keeps guided interaction chrome usable while the tour is active', () => {
    const overlaySource = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/features/onboarding/components/TourOverlay.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const overlayStyles = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/styles/features/onboarding/TourOverlay.module.css',
        import.meta.url
      ),
      'utf8'
    )
    const searchDialogSource = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/components/shell/sidebar/SidebarSessionSearchDialog.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const sessionHeaderSource = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/components/shell/sidebar/SidebarSessionHeader.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const workbenchHostSource = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/features/onboarding/components/WorkbenchTourContinuationHost.tsx',
        import.meta.url
      ),
      'utf8'
    )

    assert.match(overlaySource, /findTourScrollTargetElement/)
    assert.match(overlaySource, /AutoScrollSuspendEventName/)
    assert.equal(
      [...overlayStyles.matchAll(/\.ctaButton \{[\s\S]*?\}/g)].some((match) =>
        match[0].includes('white-space: nowrap')
      ),
      true
    )
    assert.equal(
      [...overlayStyles.matchAll(/\.ghostButton \{[\s\S]*?\}/g)].some((match) =>
        match[0].includes('white-space: nowrap')
      ),
      true
    )
    assert.match(searchDialogSource, /onOpenAutoFocus/)
    assert.match(searchDialogSource, /searchInputRef\.current\?\.focus/)
    assert.match(searchDialogSource, /data-tour-id="sidebar-session-search-panel"/)
    assert.match(sessionHeaderSource, /data-tour-id="sidebar-session-overview"/)
    assert.ok(
      workbenchHostSource.indexOf("requestMainTourContinuation('sidebar-pages')") <
        workbenchHostSource.indexOf('window.close()')
    )
  })

  void test('shows the temporary workspace recommendation on the right launcher only', () => {
    const sidebarSource = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/components/shell/sidebar/SidebarSessionList.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const launcherSource = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/features/chat/surfaces/ChatEmptyPlaceholder.tsx',
        import.meta.url
      ),
      'utf8'
    )

    assert.doesNotMatch(sidebarSource, /profileRecommended|recommendedWorkspaceSpace/)
    assert.match(launcherSource, /state\.status === 'running'[\s\S]*?readOnboardingProfile/)
    assert.match(launcherSource, /data-recommended=\{recommended\}/)
    assert.match(launcherSource, /data-tour-voice-option=\{t\(descriptor\.labelKey\)\}/)
  })

  void test('retreats to an explicit recoverable step instead of a closed transient menu', () => {
    resetTourStore()
    startTour(tour, steps)
    tourStore.setState({ stepIndex: 3 })

    retreatTour('model-menu-open')

    assert.equal(tourStore.getState().steps[tourStore.getState().stepIndex]?.id, 'model-menu-open')
    resetTourStore()
  })

  void test('keeps four send-content cards in every workspace without restoring multi-agent teaching', () => {
    const topicSteps = NewUserTour.steps.filter((step) => step.content === 'topic-choice')

    assert.equal(topicSteps.length, 3)
    for (const step of topicSteps) {
      assert.equal(step.topicChoices?.length, 4)
      assert.equal(
        step.topicChoices?.some((choice) => `${choice.icon}` === 'multi-agent'),
        false
      )
    }
    assert.equal(
      NewUserTour.steps.some((step) => `${step.optionalFeature}` === 'multi-agent'),
      false
    )
  })

  void test('lets project onboarding create a project or open an existing one', () => {
    const chooseFolder = NewUserTour.steps.find((step) => step.id === 'project-choose-folder')
    const setupSource = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/features/chat/surfaces/ProjectWorkspaceSetupPlaceholder.tsx',
        import.meta.url
      ),
      'utf8'
    )

    assert.equal(chooseFolder?.anchorId, 'project-setup-folder-actions')
    assert.deepEqual(chooseFolder?.advance, { kind: 'event', event: 'project-bound' })
    assert.equal(chooseFolder?.skipTargetStepId, 'sidebar-pages')
    assert.match(setupSource, /data-tour-id="project-setup-folder-actions"/)
    assert.match(setupSource, /workspace\.openProject/)
    assert.match(setupSource, /workspace\.createProject/)
    assert.doesNotMatch(setupSource, /project-setup-open-folder/)
  })

  void test('adapts project recommendations and CodeGraph teaching to the project source', () => {
    const projectTopic = NewUserTour.steps.find((step) => step.id === 'project-topic')
    assert.ok(projectTopic)

    const existingChoices = resolveTourTopicChoices(projectTopic, {
      'project-source': 'existing',
    })
    const newChoices = resolveTourTopicChoices(projectTopic, { 'project-source': 'new' })
    assert.equal(existingChoices.length, 4)
    assert.equal(newChoices.length, 4)
    assert.notDeepEqual(
      newChoices.map((choice) => choice.promptKey),
      existingChoices.map((choice) => choice.promptKey)
    )
    assert.equal(
      newChoices.every((choice) => `${choice.promptKey}`.startsWith('tour.projectNewTopic')),
      true
    )

    const existingWorkbenchSteps = buildWorkbenchTourSteps('existing')
    const newWorkbenchSteps = buildWorkbenchTourSteps('new')
    const codeGraphStep = existingWorkbenchSteps.find(
      (step) => step.id === 'workbench-codegraph-choice'
    )
    assert.equal(codeGraphStep?.anchorId, 'workbench-codegraph-choice')
    assert.deepEqual(codeGraphStep?.advance, {
      kind: 'event',
      event: 'workbench-codegraph-decided',
    })
    assert.equal(
      newWorkbenchSteps.some((step) => step.id === 'workbench-codegraph-choice'),
      false
    )
    assert.deepEqual(
      newWorkbenchSteps
        .find((step) => step.id === 'workbench-project-topic')
        ?.topicChoices?.map((choice) => choice.promptKey),
      newChoices.map((choice) => choice.promptKey)
    )
  })

  void test('records project source and suppresses CodeGraph auto-prompt for a new empty project', () => {
    withTestWindow(() => {
      resetOnboardingInteractionState()
      resetTourStore()
      startTour(NewUserTour, NewUserTour.steps)
      selectTourBranch('workspace-demo', WorkspaceSpaceKind.Project)
      let projectBoundEmitted = false
      const cleanup = NewUserTour.eventSources?.['project-bound']?.(() => {
        projectBoundEmitted = true
      })
      dispatchOnboardingProjectBound('/tmp/velaros-empty-project', 'new')
      cleanup?.()

      assert.deepEqual(readOnboardingProjectSelection(), {
        projectRoot: '/tmp/velaros-empty-project',
        source: 'new',
      })
      assert.equal(projectBoundEmitted, true)
      assert.equal(tourStore.getState().branchSelections['project-source'], 'new')

      const storage = new MemoryStorage()
      const projectId = suppressWorkbenchProjectAiIndexPromptForRootPath(
        '/tmp/velaros-empty-project',
        storage
      )
      assert.equal(getWorkbenchProjectAiIndexDecision(projectId, storage), 'skipped')
      resetOnboardingInteractionState()
      resetTourStore()
    })
  })

  void test('adapts daily-task prompts to the visual capabilities selected at onboarding', () => {
    const systemTopic = NewUserTour.steps.find((step) => step.id === 'system-topic')
    const choices = systemTopic?.topicChoices ?? []

    assert.equal(choices.length, 4)
    assert.deepEqual(
      choices.map((choice) => resolveTourTopicPromptEnhancement(choice, ['widget'])?.feature),
      ['widget', 'widget', 'widget', 'widget']
    )
    assert.deepEqual(
      choices.map(
        (choice) => resolveTourTopicPromptEnhancement(choice, ['html-artifact'])?.feature
      ),
      ['html-artifact', 'html-artifact', 'html-artifact', 'html-artifact']
    )
    assert.equal(resolveTourTopicPromptEnhancement(choices[2]!, [])?.feature, undefined)
  })

  void test('lets the visible composer claim a requested prompt feature activation', () => {
    withTestWindow(() => {
      let activatedFeature: unknown = null
      const handleActivation = (event: Event): void => {
        activatedFeature = claimChatPromptFeatureActivation(event)
      }
      window.addEventListener(ActivateChatPromptFeatureEventName, handleActivation)

      const handled = requestActivateChatPromptFeature('html-artifact')

      window.removeEventListener(ActivateChatPromptFeatureEventName, handleActivation)
      assert.equal(handled, true)
      assert.equal(activatedFeature, 'html-artifact')
    })
  })

  void test('offers theme selection before onboarding profile preferences', () => {
    const themeStepIndex = NewUserTour.steps.findIndex((step) => step.content === 'theme-choice')
    const profileStepIndex = NewUserTour.steps.findIndex(
      (step) => step.content === 'onboarding-profile'
    )

    assert.equal(themeStepIndex > 0, true)
    assert.equal(profileStepIndex, themeStepIndex + 1)
  })

  void test('keeps every selected workspace route internally reachable through finish', () => {
    const workspaces = [
      WorkspaceSpaceKind.System,
      WorkspaceSpaceKind.Project,
      WorkspaceSpaceKind.Browser,
    ] as const
    const optionalFeatures: readonly OnboardingOptionalFeature[] = [
      'scheduled-tasks',
      'memory',
      'skills',
      'velaros-control',
      'office',
      'widget',
      'html-artifact',
    ]

    for (const workspace of workspaces) {
      resetTourStore()
      startTour(NewUserTour, NewUserTour.steps)
      selectTourOptionalFeatures(optionalFeatures)
      selectTourBranch('workspace-demo', workspace)

      const selectedSteps = tourStore.getState().steps
      const selectedIds = new Set(selectedSteps.map((step) => step.id))
      assert.equal(selectedIds.size, selectedSteps.length)
      assert.equal(selectedIds.has(`${workspace}-topic`), true)
      assert.equal(selectedIds.has('finish'), true)

      for (const otherWorkspace of workspaces) {
        if (otherWorkspace === workspace) continue
        assert.equal(
          selectedSteps.some((step) => step.runtimeBranch?.value === otherWorkspace),
          false
        )
      }

      const normalizedOptionalFeatures = new Set(tourStore.getState().optionalFeatures ?? [])
      for (const feature of optionalFeatures) {
        if (feature === 'scheduled-tasks') {
          assert.equal(selectedIds.has('tasks-page-overview'), true)
          continue
        }
        const shouldIncludeFeature =
          normalizedOptionalFeatures.has(feature) &&
          (!['office', 'widget', 'html-artifact'].includes(feature) ||
            workspace === WorkspaceSpaceKind.System)
        assert.equal(
          selectedSteps.some((step) => step.optionalFeature === feature),
          shouldIncludeFeature,
          `${workspace} route should apply the scope for optional feature ${feature}`
        )
      }

      for (const step of selectedSteps) {
        if (step.advance.kind === 'event') {
          assert.equal(
            typeof NewUserTour.eventSources?.[step.advance.event],
            'function',
            `${step.id} should have an event source`
          )
        }
        for (const targetId of [
          step.advanceTargetStepId,
          step.retreatTargetStepId,
          step.skipTargetStepId,
          step.followupTargetStepId,
          step.followupNextStepId,
        ]) {
          if (targetId) {
            assert.equal(
              selectedIds.has(targetId),
              true,
              `${step.id} should point to a selected step: ${targetId}`
            )
          }
        }
      }
    }

    resetTourStore()
  })

  void test('waits for real composer menus and skips each transient pair as a unit', () => {
    for (const workspace of ['system', 'project', 'browser'] as const) {
      const addOpen = NewUserTour.steps.find((step) => step.id === `${workspace}-add-menu-open`)
      const addMenu = NewUserTour.steps.find((step) => step.id === `${workspace}-add-menu`)
      const modelOpen = NewUserTour.steps.find((step) => step.id === `${workspace}-model-menu-open`)
      const modelMenu = NewUserTour.steps.find((step) => step.id === `${workspace}-model-menu`)

      assert.deepEqual(addOpen?.advance, {
        kind: 'event',
        event: 'composer-add-menu-opened',
      })
      assert.equal(addOpen?.skipTargetStepId, `${workspace}-model-menu-open`)
      assert.equal(addOpen?.lockComposerSend, true)
      assert.equal(addMenu?.missingAnchor, 'skip')
      assert.equal(addMenu?.lockComposerSend, true)
      assert.equal(addMenu?.retreatTargetStepId, `${workspace}-add-menu-open`)

      assert.deepEqual(modelOpen?.advance, {
        kind: 'event',
        event: 'composer-model-menu-opened',
      })
      assert.equal(modelOpen?.skipTargetStepId, `${workspace}-send`)
      assert.equal(modelOpen?.lockComposerSend, true)
      assert.equal(modelMenu?.missingAnchor, 'skip')
      assert.equal(modelMenu?.lockComposerSend, true)
      assert.equal(modelMenu?.retreatTargetStepId, `${workspace}-model-menu-open`)
    }
  })

  void test('skips interaction chains directly to the next stage', () => {
    resetTourStore()
    startTour(NewUserTour, NewUserTour.steps)
    selectTourOptionalFeatures(['office'])
    selectTourBranch('workspace-demo', WorkspaceSpaceKind.System)

    goToTourStep('system-plugin-menu-open')
    skipTourStep('system-rendering-menu-open')
    assert.equal(
      tourStore.getState().steps[tourStore.getState().stepIndex]?.id,
      'system-model-menu-open'
    )

    goToTourStep('system-send')
    skipTourStep('sidebar-pages')
    assert.equal(tourStore.getState().steps[tourStore.getState().stepIndex]?.id, 'sidebar-pages')

    for (const step of NewUserTour.steps.filter((candidate) => candidate.allowSkipStep)) {
      assert.equal(
        typeof step.skipTargetStepId,
        'string',
        `${step.id} should skip to the next stage`
      )
    }

    resetTourStore()
  })

  void test('inserts every selected daily capability into the already-open composer menu', () => {
    const expectedAnchors = new Map([
      ['system-plugin-menu-open', 'chat-add-menu-plugins'],
      ['system-office', 'chat-plugin-office'],
      ['system-rendering-menu-open', 'chat-add-menu-rendering'],
      ['system-widget', 'chat-rendering-widget'],
      ['system-html-artifact', 'chat-rendering-html-artifact'],
    ])

    for (const [stepId, anchorId] of expectedAnchors) {
      const step = NewUserTour.steps.find((candidate) => candidate.id === stepId)
      assert.equal(step?.anchorId, anchorId)
      assert.deepEqual(step?.location, { page: 'chat' })
      assert.deepEqual(step?.runtimeBranch, {
        group: 'workspace-demo',
        value: WorkspaceSpaceKind.System,
      })
    }

    for (const stepId of ['system-office', 'system-widget', 'system-html-artifact']) {
      const step = NewUserTour.steps.find((candidate) => candidate.id === stepId)
      assert.equal(step?.missingAnchor, 'skip')
      assert.deepEqual(step?.advance, { kind: 'next' })
    }

    assert.equal(
      NewUserTour.steps.find((step) => step.id === 'system-add-menu')?.composerMenuLock,
      'primary'
    )
    assert.equal(
      NewUserTour.steps.find((step) => step.id === 'system-plugin-menu-open')?.composerMenuLock,
      'primary'
    )
    assert.equal(
      NewUserTour.steps.find((step) => step.id === 'system-office')?.composerMenuLock,
      'plugins'
    )
    assert.equal(
      NewUserTour.steps.find((step) => step.id === 'system-widget')?.composerMenuLock,
      'rendering'
    )
    assert.equal(
      NewUserTour.steps.find((step) => step.id === 'system-html-artifact')?.composerMenuLock,
      'rendering'
    )
    assert.equal(
      NewUserTour.steps.find((step) => step.id === 'system-model-menu-open')
        ?.closeComposerMenusOnEnter,
      true
    )

    resetTourStore()
    startTour(NewUserTour, NewUserTour.steps)
    selectTourOptionalFeatures(['office', 'widget'])
    selectTourBranch('workspace-demo', WorkspaceSpaceKind.System)
    const selectedIds = tourStore.getState().steps.map((step) => step.id)
    assert.equal(selectedIds.includes('system-widget'), true)
    assert.equal(selectedIds.includes('system-html-artifact'), false)
    assert.equal(selectedIds.includes('system-office'), true)
    assert.equal(selectedIds.filter((id) => id === 'system-plugin-menu-open').length, 1)
    assert.equal(selectedIds.filter((id) => id === 'system-rendering-menu-open').length, 1)

    resetTourStore()
    startTour(NewUserTour, NewUserTour.steps)
    selectTourOptionalFeatures(['html-artifact'])
    selectTourBranch('workspace-demo', WorkspaceSpaceKind.System)
    const htmlOnlyIds = tourStore.getState().steps.map((step) => step.id)
    assert.equal(htmlOnlyIds.includes('system-html-artifact'), true)
    assert.equal(htmlOnlyIds.includes('system-widget'), false)
    assert.equal(htmlOnlyIds.includes('system-plugin-menu-open'), false)
    assert.equal(htmlOnlyIds.includes('system-rendering-menu-open'), true)
    assert.deepEqual(tourStore.getState().optionalFeatures, ['html-artifact'])

    resetTourStore()
    startTour(NewUserTour, NewUserTour.steps)
    selectTourOptionalFeatures(['widget', 'html-artifact'])
    selectTourBranch('workspace-demo', WorkspaceSpaceKind.System)
    const combinedRenderingIds = tourStore.getState().steps.map((step) => step.id)
    assert.equal(combinedRenderingIds.includes('system-widget'), true)
    assert.equal(combinedRenderingIds.includes('system-html-artifact'), true)
    assert.deepEqual(tourStore.getState().optionalFeatures, ['widget', 'html-artifact'])

    for (const legacyStepId of [
      'optional-office-menu-open',
      'optional-office-plugins-open',
      'optional-office',
      'optional-widget-menu-open',
      'optional-widget-plugins-open',
      'optional-widget',
      'optional-html-artifact-menu-open',
      'optional-html-artifact',
    ])
      assert.equal(
        NewUserTour.steps.some((step) => step.id === legacyStepId),
        false
      )

    resetTourStore()
  })

  void test('keeps HTML Live Preview beside Widget in the rendering submenu', () => {
    const source = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/components/chat/composer/addMenu/ComposerAddMenuPrimaryPanel.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const pluginSource = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/components/chat/composer/addMenu/ComposerAddMenuSubmenuSections.tsx',
        import.meta.url
      ),
      'utf8'
    )

    assert.doesNotMatch(source, /case 'html-artifact'/)
    assert.match(source, /case 'rendering'/)
    assert.match(pluginSource, /option\.id === 'html-artifact'/)
    assert.match(pluginSource, /chat-rendering-widget/)
    assert.match(pluginSource, /chat-rendering-html-artifact/)
  })

  void test('keeps replay guidance inside the final tour instead of spawning a second guide', () => {
    const openAccount = NewUserTour.steps.find((step) => step.id === 'finish-open-account')
    const finish = NewUserTour.steps.find((step) => step.id === 'finish')
    const control = NewUserTour.steps.find((step) => step.id === 'optional-velaros-control')

    assert.equal(openAccount?.anchorId, 'sidebar-account')
    assert.deepEqual(openAccount?.advance, { kind: 'anchor-click' })
    assert.equal(finish?.anchorId, 'sidebar-account-tour')
    assert.equal(finish?.retreatTargetStepId, 'finish-open-account')
    assert.equal(finish?.ctaKey, 'tour.meetPetCta')
    assert.equal(
      NewUserTour.steps.some((step) => step.id === 'pet-dismiss-help'),
      false
    )
    assert.equal(NewUserTour.steps.at(-1)?.id, 'finish')
    assert.equal(control?.anchorId, 'skill-card-velaros-control')
    assert.equal(control?.missingAnchor, 'skip')
  })

  void test('summons Hajimi from the selected onboarding path and carries launch state into the first frame', () => {
    const hostSource = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/features/onboarding/components/TourHost.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const windowManagerSource = readFileSync(
      new URL('../../../../../../apps/desktop/src/main/bootstrap/WindowManager.ts', import.meta.url),
      'utf8'
    )
    const rootRuntimeSource = readFileSync(
      new URL('../../../../../../apps/desktop/src/renderer/src/runtime/RootRuntime.tsx', import.meta.url),
      'utf8'
    )
    const petWindowSource = readFileSync(
      new URL('../../../../../../apps/desktop/src/renderer/src/features/pet/PetWindowPage.tsx', import.meta.url),
      'utf8'
    )
    const petRealtimeVoiceSource = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/features/pet/usePetRealtimeVoice.ts',
        import.meta.url
      ),
      'utf8'
    )
    const compositionSource = readFileSync(
      new URL('../../../../../../apps/desktop/src/main/bootstrap/Composition.ts', import.meta.url),
      'utf8'
    )
    const hookCliSource = readFileSync(
      new URL('../../../../../../scripts/tools/velar-hooks.mjs', import.meta.url),
      'utf8'
    )
    const overlaySource = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/features/onboarding/components/TourOverlay.tsx',
        import.meta.url
      ),
      'utf8'
    )

    assert.match(hostSource, /definition\.id === NewUserTour\.id[\s\S]*?petDismiss\(\)/)
    assert.match(
      hostSource,
      /definition\.id === NewUserTour\.id && options\.guidanceMode !== 'voice'/
    )
    assert.match(hostSource, /currentStep\?\.id === 'finish'[\s\S]*?openPetWindow\(/)
    assert.match(hostSource, /currentStep\?\.id !== 'welcome'[\s\S]*?startRealtimeOnboarding: true/)
    assert.match(hostSource, /onPetVoiceGuideFeature[\s\S]*?showPetVoiceGuideFeature/)
    assert.equal((hostSource.match(/openPetWindow\(/g) ?? []).length, 2)
    const voiceGuideHandler = hostSource.slice(
      hostSource.indexOf('const handleStartVoiceGuide'),
      hostSource.indexOf('const handleRetreat')
    )
    assert.match(
      voiceGuideHandler,
      /startRealtimeOnboarding: true[\s\S]*?activateTourVoiceGuidance\(\)/
    )
    assert.doesNotMatch(voiceGuideHandler, /advanceTour\(|skipTour\(/)
    assert.doesNotMatch(voiceGuideHandler, /petTourGreeting|greeting:/)
    assert.match(hostSource, /visibleOptions[\s\S]*?setPetOnboardingTourContext/)
    assert.match(hostSource, /selectedOptions[\s\S]*?setPetOnboardingTourContext/)
    assert.match(
      hostSource,
      /case 'choose':[\s\S]*?!isVoiceTourOptionSelected\(option\)[\s\S]*?clickVoiceTourTarget\(option\)/
    )
    assert.match(hostSource, /visibleOptions\.length > 0[\s\S]*?add\('choose'\)/)
    assert.match(hostSource, /onPetVoiceTourCommand[\s\S]*?handlePetVoiceTourCommand/)
    assert.match(
      hostSource,
      /command\.action === 'open'[\s\S]*?requestTourStart\(NewUserTour\.id, 'voice'\)/
    )
    assert.match(hostSource, /command\.action === 'exit'[\s\S]*?handleSkipTour\(\)/)
    assert.match(hostSource, /guidanceMode === 'voice'[\s\S]*?advanceTour\(\)[\s\S]*?return/)
    assert.match(overlaySource, /data-tour-voice-action="next"/)
    assert.match(overlaySource, /data-tour-voice-option=/)
    assert.match(overlaySource, /voiceStartingRef/)
    assert.match(windowManagerSource, /petRouteParams\.set\('greeting', request\.greeting\)/)
    assert.match(windowManagerSource, /petRouteParams\.set\('startRealtimeOnboarding', 'true'\)/)
    assert.match(windowManagerSource, /handlePetGetOnboardingTourContext/)
    assert.match(windowManagerSource, /event\.sender !== mainWindow\.webContents/)
    assert.match(
      windowManagerSource,
      /onCreated: \(created\) => \{[\s\S]*?this\.petWindow = created/
    )
    assert.match(
      rootRuntimeSource,
      /<PetWindowPage[\s\S]*?initialGreeting=\{petWindowConfig\.greeting\}[\s\S]*?initialRealtimeOnboarding=/
    )
    assert.match(
      petWindowSource,
      /useState<Nullable<string>>\([\s\S]*?toNullable\(initialGreeting\?\.text\)/
    )
    assert.match(petWindowSource, /'tour\.petRealtimeOpeningLine'/)
    assert.match(petWindowSource, /'tour\.petRealtimeContinuationPrompt'/)
    assert.match(petWindowSource, /'tour\.petRealtimeOnboardingOpeningLine'/)
    assert.match(petWindowSource, /'tour\.petRealtimeOnboardingContinuationPrompt'/)
    assert.match(
      petWindowSource,
      /event\.kind === 'debug-realtime-input'[\s\S]*?realtimeVoice\.injectDebugTurn/
    )
    assert.match(petRealtimeVoiceSource, /petGetOnboardingTourContext/)
    assert.match(petRealtimeVoiceSource, /petControlOnboardingTour/)
    assert.match(petRealtimeVoiceSource, /case 'open_velaros_onboarding'/)
    assert.match(petRealtimeVoiceSource, /case 'close_velaros_onboarding'/)
    assert.match(
      petRealtimeVoiceSource,
      /buildPetDebugSimulatedUserPrompt[\s\S]*?Codex 给我的指令是/
    )
    assert.match(petRealtimeVoiceSource, /不要说“我会先复述你的话”/)
    assert.match(compositionSource, /command\.op === 'say'[\s\S]*?kind: 'debug-realtime-input'/)
    assert.match(hookCliSource, /pet open \[--locale en-US\] \[--onboarding\]/)
    assert.match(hookCliSource, /pet say \[--no-repeat\] <message>/)
    const openingLineCommit = petRealtimeVoiceSource.indexOf('setTranscript(immediateOpeningLine)')
    const credentialRequest = petRealtimeVoiceSource.indexOf('createRealtimeAudioClientSecret')
    assert.notEqual(openingLineCommit, -1)
    assert.notEqual(credentialRequest, -1)
    assert.ok(openingLineCommit < credentialRequest)
  })

  void test('queues the once-per-version update guide behind onboarding and anchors it to visible progress', () => {
    const first = createDesktopUpdateTour('1.2.3')
    const second = createDesktopUpdateTour('1.2.4')
    const hostSource = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/features/onboarding/components/TourHost.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const updateButtonSource = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/components/shell/sidebar/SidebarAccountMenu.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const updateButtonStyles = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/styles/components/shell/SidebarAccountMenu.module.css',
        import.meta.url
      ),
      'utf8'
    )

    assert.notEqual(first.id, second.id)
    assert.equal(first.version, 1)
    assert.equal(first.steps[0]?.anchorId, 'sidebar-desktop-update')
    withTestWindow(() => {
      resetTourProgress(first.id)
      resetTourProgress(second.id)
      markTourShown(first)
      assert.equal(hasTourBeenShown(first), true)
      assert.equal(hasTourBeenShown(second), false)
    })
    assert.match(hostSource, /pendingUpdateVersionRef/)
    assert.match(hostSource, /requestedTourId === NewUserTour\.id/)
    assert.match(hostSource, /shouldAutoStartTour\(NewUserTour\)/)
    assert.match(hostSource, /launchTour\(definition, undefined, \{ recordShown: true \}\)/)
    assert.match(updateButtonSource, /data-tour-id="sidebar-desktop-update"/)
    assert.match(updateButtonSource, /<BubbleTooltip/)
    assert.doesNotMatch(updateButtonSource, /styles\.updateText/)
    assert.match(updateButtonSource, /updateRequiredDownloadingLabel/)
    assert.match(updateButtonSource, /styles\.updateProgressRing/)
    assert.match(updateButtonSource, /phase === 'downloading'/)
    assert.match(updateButtonStyles, /--desktop-update-progress/)
  })

  void test('turns the final replay click into a clean restart from the first step', () => {
    resetTourStore()
    startTour(NewUserTour, NewUserTour.steps)
    goToTourStep('finish')

    requestTourStart(NewUserTour.id)

    assert.equal(tourStore.getState().status, 'idle')
    assert.equal(tourStore.getState().tour, null)
    assert.equal(tourStore.getState().steps.length, 0)
    assert.equal(tourStore.getState().requestedTourId, NewUserTour.id)
    assert.equal(tourStore.getState().requestedGuidanceMode, 'manual')

    clearTourStartRequest()
    startTour(NewUserTour, NewUserTour.steps)
    assert.equal(tourStore.getState().status, 'running')
    assert.equal(tourStore.getState().stepIndex, 0)
    assert.equal(tourStore.getState().steps[0]?.id, NewUserTour.steps[0]?.id)

    resetTourStore()
  })

  void test('requests Hajimi-opened onboarding in voice guidance mode', () => {
    resetTourStore()

    requestTourStart(NewUserTour.id, 'voice')

    assert.equal(tourStore.getState().status, 'idle')
    assert.equal(tourStore.getState().requestedTourId, NewUserTour.id)
    assert.equal(tourStore.getState().requestedGuidanceMode, 'voice')

    clearTourStartRequest()
    assert.equal(tourStore.getState().requestedTourId, null)
    assert.equal(tourStore.getState().requestedGuidanceMode, 'manual')
    resetTourStore()
  })

  void test('keeps the static onboarding step running after voice guidance starts', () => {
    withTestWindow(() => {
      resetTourStore()
      resetTourProgress(tour.id)
      startTour(tour, steps)

      activateTourVoiceGuidance()

      assert.equal(tourStore.getState().status, 'running')
      assert.equal(tourStore.getState().guidanceMode, 'voice')
      assert.equal(tourStore.getState().steps[0]?.id, 'topic')
      assert.equal(hasTourBeenShown(tour), false)
      resetTourProgress(tour.id)
      resetTourStore()
    })
  })

  void test('routes follow-up chat into an interactive full-conversation spotlight', () => {
    const expectedTargets = new Map([
      ['system-followup', { freeChatId: 'system-free-chat', nextStepId: 'sidebar-pages' }],
      ['project-followup', { freeChatId: 'project-free-chat', nextStepId: 'sidebar-pages' }],
      [
        'browser-followup',
        { freeChatId: 'browser-free-chat', nextStepId: 'browser-layout-controls' },
      ],
    ])

    for (const [followupId, targets] of expectedTargets) {
      const followup = NewUserTour.steps.find((step) => step.id === followupId)
      const freeChat = NewUserTour.steps.find((step) => step.id === targets.freeChatId)

      assert.equal(followup?.followupTargetStepId, targets.freeChatId)
      assert.equal(followup?.followupNextStepId, targets.nextStepId)
      assert.equal(freeChat?.anchorId, 'chat-conversation')
      assert.equal(freeChat?.scrollTargetAnchorId, 'chat-output')
      assert.deepEqual(freeChat?.advance, { kind: 'next' })
    }
  })

  void test('teaches browser element picking without trapping an empty browser workspace', () => {
    const openPage = NewUserTour.steps.find((step) => step.id === 'browser-topic')
    const browseLeft = NewUserTour.steps.find((step) => step.id === 'browser-browse-left')
    const toolbar = NewUserTour.steps.find((step) => step.id === 'browser-toolbar')
    const mainPane = NewUserTour.steps.find((step) => step.id === 'browser-main-pane')
    const aiTask = NewUserTour.steps.find((step) => step.id === 'browser-ai-task')
    const liveDemo = NewUserTour.steps.find((step) => step.id === 'browser-output')
    const picker = NewUserTour.steps.find((step) => step.id === 'browser-element-picker')
    const page = NewUserTour.steps.find((step) => step.id === 'browser-element-picker-page')
    const selection = NewUserTour.steps.find((step) => step.id === 'browser-element-selection')

    assert.equal(openPage?.content, 'topic-choice')
    assert.equal(openPage?.topicChoices?.length, 4)
    assert.deepEqual(
      openPage?.topicChoices?.map((choice) => choice.labelKey),
      [
        'tour.browserPageCustom',
        'tour.browserPageTechNews',
        'tour.browserPageOpenSource',
        'tour.browserPageTutorial',
      ]
    )
    assert.deepEqual(
      openPage?.topicChoices?.map((choice) => choice.browserAddress),
      [
        '',
        'https://news.ycombinator.com/',
        'https://github.com/trending',
        'https://developer.mozilla.org/docs/Learn_web_development',
      ]
    )
    assert.deepEqual(openPage?.advance, { kind: 'anchor-click' })

    assert.equal(browseLeft?.anchorId, 'browser-start-search')
    assert.deepEqual(browseLeft?.advance, {
      kind: 'event',
      event: 'browser-start-page-submitted',
    })
    assert.equal(browseLeft?.ctaKey, undefined)
    assert.equal(browseLeft?.retreatTargetStepId, 'browser-topic')
    assert.equal(toolbar?.anchorId, 'browser-toolbar')
    assert.equal(toolbar?.retreatTargetStepId, 'browser-browse-left')
    assert.equal(mainPane?.retreatTargetStepId, 'browser-toolbar')
    assert.equal(aiTask?.anchorId, 'chat-composer')
    assert.equal(aiTask?.demoDraftFromBrowserPageChoice, true)
    assert.equal(aiTask?.ensureBrowserSideChatOpen, true)
    assert.equal(aiTask?.lockComposerSend, true)
    assert.equal(liveDemo?.anchorId, 'browser-automation-stage')
    assert.equal(liveDemo?.ensureBrowserSideChatOpen, true)
    assert.equal(liveDemo?.scrollTargetAnchorId, 'chat-output')

    assert.equal(picker?.anchorId, 'browser-element-picker-button')
    assert.deepEqual(picker?.advance, { kind: 'anchor-click' })
    assert.equal(picker?.allowSkipStep, true)
    assert.equal(picker?.skipTargetStepId, 'browser-ai-task')
    assert.equal(picker?.retreatTargetStepId, 'browser-main-pane')

    assert.equal(page?.anchorId, 'browser-main-pane')
    assert.deepEqual(page?.advance, {
      kind: 'event',
      event: 'browser-element-picker-finished',
    })
    assert.equal(page?.closeBrowserElementPickerOnAdvance, true)
    assert.equal(page?.skipTargetStepId, 'browser-ai-task')

    assert.equal(selection?.anchorId, 'chat-browser-element-selection')
    assert.equal(selection?.missingAnchor, 'skip')
    assert.equal(selection?.anchorTimeoutMs, 1200)
  })

  void test('teaches answer links only in system and project workspaces', () => {
    assert.equal(
      NewUserTour.steps.some((step) => step.id === 'system-result-link'),
      true
    )
    assert.equal(
      NewUserTour.steps.some((step) => step.id === 'project-result-link'),
      true
    )
    assert.equal(
      NewUserTour.steps.some((step) => step.id === 'browser-result-link'),
      false
    )
  })

  void test('orders teaching by dependency and avoids repeated page hopping', () => {
    const stepIds = NewUserTour.steps.map((step) => step.id)
    const expectOrdered = (orderedIds: readonly string[]): void => {
      const indexes = orderedIds.map((id) => stepIds.indexOf(id))
      assert.equal(
        indexes.every((index) => index >= 0),
        true
      )
      assert.equal(
        indexes.every((index, position) => position === 0 || indexes[position - 1] < index),
        true,
        orderedIds.join(' -> ')
      )
    }

    expectOrdered([
      'browser-topic',
      'browser-browse-left',
      'browser-toolbar',
      'browser-main-pane',
      'browser-element-picker',
      'browser-element-picker-page',
      'browser-element-selection',
      'browser-ai-task',
      'browser-send',
      'browser-output',
      'browser-followup',
      'browser-layout-controls',
    ])
    expectOrdered([
      'system-add-menu-open',
      'system-add-menu',
      'system-plugin-menu-open',
      'system-office',
      'system-rendering-menu-open',
      'system-widget',
      'system-html-artifact',
      'system-model-menu-open',
      'system-send',
      'sidebar-pages',
      'workbench-page-overview',
      'workbench-project-actions',
      'workbench-project-list',
      'tasks-page-overview',
      'tasks-create',
      'tasks-manage',
      'tasks-background',
      'settings-page-overview',
      'model-deep',
      'permission-mode',
      'optional-memory',
      'optional-skills',
      'optional-velaros-control-market-open',
      'plugin-marketplace-official',
      'plugin-marketplace-regular',
      'settings-section-finish',
      'sidebar-sessions-overview',
      'sidebar-session-new-folder',
      'sidebar-workspaces',
      'workspace-folder-add',
      'workspace-pick',
      'sidebar-folder-archive',
      'sidebar-folder-archive-confirm',
      'sidebar-archive-account',
      'sidebar-archive-entry',
      'archive-demo-session',
      'archive-demo-restore',
      'sidebar-session-search',
      'sidebar-session-search-panel',
      'workspace-spaces',
    ])
  })

  void test('keeps models, permissions, memory, Skills and plugins inside Settings', () => {
    const featureStageIds = [
      'settings-page-overview',
      'model-deep',
      'permission-mode',
      'optional-memory',
      'optional-skills',
      'optional-velaros-control-market-open',
      'optional-velaros-control',
      'plugin-marketplace-official',
      'plugin-marketplace-regular',
      'settings-section-finish',
    ]
    const featureIndexes = featureStageIds.map((stepId) =>
      NewUserTour.steps.findIndex((step) => step.id === stepId)
    )
    const pluginIndexes = [
      NewUserTour.steps.findIndex((step) => step.id === 'plugin-marketplace-official'),
      NewUserTour.steps.findIndex((step) => step.id === 'plugin-marketplace-regular'),
    ]
    const earlierFeatureIndexes = featureIndexes.slice(0, -3).filter((index) => index >= 0)

    assert.equal(
      pluginIndexes.every((pluginIndex) =>
        earlierFeatureIndexes.every((featureIndex) => featureIndex < pluginIndex)
      ),
      true
    )
    assert.equal(
      pluginIndexes.every(
        (pluginIndex) =>
          pluginIndex < NewUserTour.steps.findIndex((step) => step.id === 'settings-section-finish')
      ),
      true
    )
    assert.equal(
      NewUserTour.steps.some((step) => step.id === 'optional-scheduled-tasks'),
      false
    )
  })

  void test('follows sidebar page clicks into independent page teaching modules', () => {
    withTestWindow(() => {
      resetTourStore()
      startTour(NewUserTour, NewUserTour.steps)
      goToTourStep('sidebar-pages')

      const hub = tourStore.getState().steps[tourStore.getState().stepIndex]
      assert.deepEqual(hub?.advance, { kind: 'event', event: 'sidebar-page-selected' })
      assert.equal(hub?.showAdvanceButton, true)
      assert.equal(hub?.advanceTargetStepId, 'sidebar-sessions-overview')

      const cleanup = NewUserTour.eventSources?.['sidebar-page-selected']?.(() => {})
      dispatchOnboardingSidebarPageSelected('tasks')
      cleanup?.()

      assert.equal(
        tourStore.getState().steps[tourStore.getState().stepIndex]?.id,
        'tasks-page-overview'
      )
      resetTourStore()

      startTour(NewUserTour, NewUserTour.steps)
      goToTourStep('sidebar-pages')
      const chatCleanup = NewUserTour.eventSources?.['sidebar-page-selected']?.(() => {})
      dispatchOnboardingSidebarPageSelected('chat')
      chatCleanup?.()

      assert.equal(
        tourStore.getState().steps[tourStore.getState().stepIndex]?.id,
        'sidebar-sessions-overview'
      )
      resetTourStore()
    })
  })

  void test('publishes sidebar page selections for the active tour hub', () => {
    withTestWindow(() => {
      let page: unknown = null
      const handleSelection = (event: Event): void => {
        page = event instanceof CustomEvent ? event.detail?.page : null
      }
      window.addEventListener(OnboardingSidebarPageSelectedEventName, handleSelection)

      dispatchOnboardingSidebarPageSelected('settings')

      window.removeEventListener(OnboardingSidebarPageSelectedEventName, handleSelection)
      assert.equal(page, 'settings')
    })
  })

  void test('anchors every page teaching module to its real page controls', () => {
    const projectManagerSource = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/features/workbench/components/project/ProjectManager.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const tasksPageSource = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/features/tasks/TasksPagePresentation.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const settingsFrameSource = readFileSync(
      new URL(
        '../../../../../../apps/desktop/src/renderer/src/components/settings/layout/SettingsTabsFrame.tsx',
        import.meta.url
      ),
      'utf8'
    )

    for (const anchor of [
      'workbench-project-manager',
      'workbench-project-actions',
      'workbench-project-list',
    ])
      assert.match(projectManagerSource, new RegExp(`data-tour-id="${anchor}"`))
    for (const anchor of [
      'scheduled-task-options',
      'scheduled-task-create',
      'scheduled-task-list',
      'background-task-list',
    ])
      assert.match(tasksPageSource, new RegExp(`data-tour-id="${anchor}"`))
    assert.match(settingsFrameSource, /data-tour-id="settings-navigation"/)
  })

  void test('closes the create-archive-manage-restore loop before search and the Dock', () => {
    const chatHome = NewUserTour.steps.find((step) => step.id === 'chat-home')
    const launcher = NewUserTour.steps.find((step) => step.id === 'workspace-launcher-pick')
    const sessionsOverview = NewUserTour.steps.find(
      (step) => step.id === 'sidebar-sessions-overview'
    )
    const newFolder = NewUserTour.steps.find((step) => step.id === 'sidebar-session-new-folder')
    const workspaces = NewUserTour.steps.find((step) => step.id === 'sidebar-workspaces')
    const folderAdd = NewUserTour.steps.find((step) => step.id === 'workspace-folder-add')
    const workspacePick = NewUserTour.steps.find((step) => step.id === 'workspace-pick')
    const archive = NewUserTour.steps.find((step) => step.id === 'sidebar-folder-archive')
    const archiveConfirm = NewUserTour.steps.find(
      (step) => step.id === 'sidebar-folder-archive-confirm'
    )
    const archiveAccount = NewUserTour.steps.find((step) => step.id === 'sidebar-archive-account')
    const archiveEntry = NewUserTour.steps.find((step) => step.id === 'sidebar-archive-entry')
    const archiveSession = NewUserTour.steps.find((step) => step.id === 'archive-demo-session')
    const archiveRestore = NewUserTour.steps.find((step) => step.id === 'archive-demo-restore')
    const search = NewUserTour.steps.find((step) => step.id === 'sidebar-session-search')
    const searchPanel = NewUserTour.steps.find((step) => step.id === 'sidebar-session-search-panel')
    const dock = NewUserTour.steps.find((step) => step.id === 'workspace-spaces')

    assert.equal(chatHome?.anchorId, 'sidebar-nav-chat')
    assert.deepEqual(chatHome?.advance, { kind: 'anchor-click' })
    assert.equal(launcher?.anchorId, 'workspace-launcher-options')
    assert.equal(launcher?.missingAnchor, 'center')
    assert.deepEqual(launcher?.advance, {
      kind: 'event',
      event: 'workspace-demo-selected',
    })
    assert.deepEqual(launcher?.fallbackBranches, [{ group: 'workspace-demo', value: 'system' }])
    assert.equal(sessionsOverview?.anchorId, 'sidebar-session-overview')
    assert.deepEqual(sessionsOverview?.advance, { kind: 'next' })
    assert.equal(newFolder?.anchorId, 'sidebar-session-new-folder')
    assert.deepEqual(newFolder?.advance, { kind: 'event', event: 'sidebar-demo-folder-created' })
    assert.equal(newFolder?.skipTargetStepId, 'sidebar-session-search')
    assert.equal(workspaces?.anchorId, 'sidebar-workspace-list')
    assert.equal(folderAdd?.anchorId, 'sidebar-demo-folder-add')
    assert.deepEqual(folderAdd?.advance, { kind: 'anchor-click' })
    assert.equal(folderAdd?.skipTargetStepId, 'sidebar-folder-archive')
    assert.equal(workspacePick?.anchorId, 'sidebar-folder-add-menu')
    assert.deepEqual(workspacePick?.advance, { kind: 'anchor-click' })
    assert.equal(workspacePick?.skipTargetStepId, 'sidebar-folder-archive')
    assert.equal(archive?.anchorId, 'sidebar-folder-archive')
    assert.equal(archive?.skipTargetStepId, 'sidebar-session-search')
    assert.equal(archiveConfirm?.anchorId, 'sidebar-folder-archive-confirm')
    assert.deepEqual(archiveConfirm?.advance, {
      kind: 'event',
      event: 'sidebar-demo-folder-archived',
    })
    assert.equal(archiveAccount?.anchorId, 'sidebar-account')
    assert.equal(archiveEntry?.anchorId, 'sidebar-account-archive')
    assert.equal(archiveSession?.anchorId, 'archive-demo-session')
    assert.deepEqual(archiveSession?.location, { page: 'archive' })
    assert.equal(archiveRestore?.anchorId, 'archive-demo-restore')
    assert.deepEqual(archiveRestore?.advance, {
      kind: 'event',
      event: 'sidebar-demo-folder-restored',
    })
    assert.equal(search?.anchorId, 'sidebar-session-search')
    assert.deepEqual(search?.advance, { kind: 'anchor-click' })
    assert.equal(searchPanel?.anchorId, 'sidebar-session-search-panel')
    assert.equal(searchPanel?.closeSidebarSessionSearchOnExit, true)
    assert.equal(dock?.anchorId, 'workspace-dock')

    const orderedIds = [
      'sidebar-pages',
      'sidebar-sessions-overview',
      'sidebar-session-new-folder',
      'sidebar-workspaces',
      'workspace-folder-add',
      'workspace-pick',
      'sidebar-folder-archive',
      'sidebar-folder-archive-confirm',
      'sidebar-archive-account',
      'sidebar-archive-entry',
      'archive-demo-session',
      'archive-demo-restore',
      'sidebar-session-search',
      'sidebar-session-search-panel',
      'workspace-spaces',
    ]
    const indexes = orderedIds.map((stepId) =>
      NewUserTour.steps.findIndex((step) => step.id === stepId)
    )
    assert.equal(
      indexes.every(
        (index, position) => index >= 0 && (position === 0 || indexes[position - 1] < index)
      ),
      true,
      orderedIds.join(' -> ')
    )
  })

  void test('tracks only the created onboarding folder through archive and restore events', () => {
    withTestWindow(() => {
      resetOnboardingInteractionState()
      let archived = 0
      let restored = 0
      window.addEventListener(OnboardingSidebarDemoFolderArchivedEventName, () => archived++)
      window.addEventListener(OnboardingSidebarDemoFolderRestoredEventName, () => restored++)

      dispatchOnboardingSidebarDemoFolderCreated('demo-folder')
      dispatchOnboardingSidebarDemoFolderArchived('another-folder')
      dispatchOnboardingSidebarDemoFolderRestored('another-folder')
      assert.equal(readOnboardingSidebarDemoFolderId(), 'demo-folder')
      assert.equal(archived, 0)
      assert.equal(restored, 0)

      dispatchOnboardingSidebarDemoFolderArchived('demo-folder')
      dispatchOnboardingSidebarDemoFolderRestored('demo-folder')
      assert.equal(archived, 1)
      assert.equal(restored, 1)
      resetOnboardingInteractionState()
    })
  })

  void test('publishes the selected workspace without a sidebar entry branch', () => {
    withTestWindow(() => {
      let detail: unknown = null
      const handleSelection = (event: Event): void => {
        detail = event instanceof CustomEvent ? event.detail : null
      }
      window.addEventListener(OnboardingWorkspaceDemoSelectedEventName, handleSelection)

      dispatchOnboardingWorkspaceDemoSelected(WorkspaceSpaceKind.Browser)

      window.removeEventListener(OnboardingWorkspaceDemoSelectedEventName, handleSelection)
      assert.deepEqual(detail, { space: WorkspaceSpaceKind.Browser })
    })
  })

  void test('keeps the selected browser URL separate from the later AI task', () => {
    withTestWindow(() => {
      resetOnboardingInteractionState()
      const choice = {
        address: 'https://example.com/',
        prompt: 'Demonstrate safe visual browsing.',
      }

      dispatchOnboardingBrowserPageChoiceSelected(choice)

      assert.deepEqual(readOnboardingBrowserPageChoice(), choice)
      assert.equal(consumeOnboardingBrowserStartPageDraft(), choice.address)
      assert.equal(consumeOnboardingBrowserStartPageDraft(), null)
      resetOnboardingInteractionState()
    })
  })

  void test('publishes Enter submission so the browser tour can continue automatically', () => {
    withTestWindow(() => {
      let submitted = false
      const handleSubmitted = (): void => {
        submitted = true
      }
      window.addEventListener(OnboardingBrowserStartPageSubmittedEventName, handleSubmitted, {
        once: true,
      })

      dispatchOnboardingBrowserStartPageSubmitted()

      assert.equal(submitted, true)
    })
  })

  void test('ships only the latest onboarding content version', () => {
    assert.equal(NewUserTour.version, 41)
  })

  void test('greets the signed-in user before explaining the tour', () => {
    const translate = (key: string, params?: Record<string, string | number>): string =>
      key === 'tour.welcomeTitleNamed' ? `你好，${params?.name ?? ''}` : '你好，欢迎来到 VelarOS'

    assert.equal(normalizeTourDisplayName('  Zhang   Zhenglian  '), 'Zhang Zhenglian')
    assert.equal(
      resolveTourWelcomeTitle(translate, '  Zhang   Zhenglian  '),
      '你好，Zhang Zhenglian'
    )
    assert.equal(resolveTourWelcomeTitle(translate, '   '), '你好，欢迎来到 VelarOS')
  })

  void test('auto-starts each onboarding version only once', () => {
    withTestWindow(() => {
      const definition: TourDefinition = {
        id: 'onboarding-runtime-shown-once-test',
        version: 7,
        steps,
      }
      resetTourStore()
      resetTourProgress(definition.id)

      assert.equal(shouldAutoStartTour(definition), true)
      markTourShown(definition)
      assert.equal(shouldAutoStartTour(definition), false)
      assert.equal(shouldAutoStartTour({ ...definition, version: 8 }), true)

      resetTourProgress(definition.id)
    })
  })
})
