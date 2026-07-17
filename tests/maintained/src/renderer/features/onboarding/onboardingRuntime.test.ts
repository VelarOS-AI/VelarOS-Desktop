import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import { unionSpotlightRects } from '../../../../../../src/renderer/src/features/onboarding/model/bubbleGeometry'
import { resolveHookEventAfterSequence } from '../../../../../../src/renderer/src/features/onboarding/model/hookEventCursor'
import {
  retreatTour,
  selectTourBranch,
  selectTourOptionalFeatures,
  shouldAutoStartTour,
  startTour,
  tourStore,
} from '../../../../../../src/renderer/src/features/onboarding/model/tourController'
import type { OnboardingOptionalFeature } from '../../../../../../src/renderer/src/features/onboarding/model/onboardingProfileStore'
import {
  markTourShown,
  resetTourProgress,
} from '../../../../../../src/renderer/src/features/onboarding/model/tourProgressStore'
import type {
  TourDefinition,
  TourStepDefinition,
} from '../../../../../../src/renderer/src/features/onboarding/model/tourTypes'
import { NewUserTour } from '../../../../../../src/renderer/src/features/onboarding/tours/newUserTour'
import {
  consumeOnboardingBrowserStartPageDraft,
  dispatchOnboardingBrowserPageChoiceSelected,
  dispatchOnboardingWorkspaceDemoSelected,
  OnboardingWorkspaceDemoSelectedEventName,
  readOnboardingBrowserPageChoice,
  resetOnboardingInteractionState,
} from '../../../../../../src/renderer/src/utils/onboarding/onboardingInteractionEvents'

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
    tour: null,
    steps: [],
    sourceSteps: [],
    branchSelections: {},
    optionalFeatures: null,
    stepIndex: 0,
    requestedTourId: null,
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

      for (const feature of optionalFeatures) {
        assert.equal(
          selectedSteps.some((step) => step.optionalFeature === feature),
          true,
          `${workspace} route should include optional feature ${feature}`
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

  void test('opens optional composer capabilities and spotlights their real controls', () => {
    const expectedAnchors = new Map([
      ['optional-office-menu-open', 'chat-add-menu-trigger'],
      ['optional-office-plugins-open', 'chat-add-menu-plugins'],
      ['optional-office', 'chat-plugin-office'],
      ['optional-widget-menu-open', 'chat-add-menu-trigger'],
      ['optional-widget-plugins-open', 'chat-add-menu-plugins'],
      ['optional-widget', 'chat-plugin-widget'],
      ['optional-html-artifact-menu-open', 'chat-add-menu-trigger'],
      ['optional-html-artifact', 'chat-html-artifact-toggle'],
    ])

    for (const [stepId, anchorId] of expectedAnchors) {
      const step = NewUserTour.steps.find((candidate) => candidate.id === stepId)
      assert.equal(step?.anchorId, anchorId)
      assert.deepEqual(step?.location, { page: 'chat' })
    }

    for (const stepId of ['optional-office', 'optional-widget', 'optional-html-artifact']) {
      const step = NewUserTour.steps.find((candidate) => candidate.id === stepId)
      assert.equal(step?.missingAnchor, 'skip')
      assert.equal(step?.closeComposerMenusOnAdvance, true)
    }
  })

  void test('keeps replay guidance inside the final tour instead of spawning a second guide', () => {
    const openAccount = NewUserTour.steps.find((step) => step.id === 'finish-open-account')
    const finish = NewUserTour.steps.find((step) => step.id === 'finish')
    const control = NewUserTour.steps.find((step) => step.id === 'optional-velaros-control')

    assert.equal(openAccount?.anchorId, 'sidebar-account')
    assert.deepEqual(openAccount?.advance, { kind: 'anchor-click' })
    assert.equal(finish?.anchorId, 'sidebar-account-tour')
    assert.equal(finish?.retreatTargetStepId, 'finish-open-account')
    assert.equal(control?.anchorId, 'skill-card-velaros-control')
    assert.equal(control?.missingAnchor, 'skip')
  })

  void test('routes follow-up chat into an interactive full-conversation spotlight', () => {
    const expectedTargets = new Map([
      ['system-followup', { freeChatId: 'system-free-chat', nextStepId: 'workspace-spaces' }],
      ['project-followup', { freeChatId: 'project-free-chat', nextStepId: 'workspace-spaces' }],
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

    assert.equal(browseLeft?.anchorId, 'browser-main-pane')
    assert.deepEqual(browseLeft?.advance, { kind: 'next' })
    assert.equal(browseLeft?.retreatTargetStepId, 'browser-topic')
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
    assert.equal(picker?.skipTargetStepId, 'browser-followup')
    assert.equal(picker?.retreatTargetStepId, 'browser-toolbar')

    assert.equal(page?.anchorId, 'browser-main-pane')
    assert.deepEqual(page?.advance, {
      kind: 'event',
      event: 'browser-element-picker-finished',
    })
    assert.equal(page?.closeBrowserElementPickerOnAdvance, true)
    assert.equal(page?.skipTargetStepId, 'browser-followup')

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
      'browser-ai-task',
      'browser-send',
      'browser-output',
      'browser-main-pane',
      'browser-toolbar',
      'browser-element-picker',
      'browser-element-picker-page',
      'browser-element-selection',
      'browser-followup',
      'browser-layout-controls',
    ])
    expectOrdered([
      'workspace-spaces',
      'optional-office-menu-open',
      'optional-widget-menu-open',
      'optional-html-artifact-menu-open',
      'sidebar-pages',
      'optional-scheduled-tasks',
      'optional-memory',
      'optional-skills',
      'optional-velaros-control-market-open',
      'plugin-marketplace-official',
      'plugin-marketplace-regular',
      'model-deep',
      'permission-mode',
    ])
  })

  void test('uses only the right-side launcher and keeps a safe missing-anchor branch', () => {
    const chatHome = NewUserTour.steps.find((step) => step.id === 'chat-home')
    const launcher = NewUserTour.steps.find((step) => step.id === 'workspace-launcher-pick')
    const sidebarStepIds = ['sidebar-workspaces', 'workspace-folder-add', 'workspace-pick']

    assert.equal(chatHome?.anchorId, 'sidebar-nav-chat')
    assert.deepEqual(chatHome?.advance, { kind: 'anchor-click' })
    assert.equal(launcher?.anchorId, 'workspace-launcher-options')
    assert.equal(launcher?.missingAnchor, 'center')
    assert.deepEqual(launcher?.advance, {
      kind: 'event',
      event: 'workspace-demo-selected',
    })
    assert.deepEqual(launcher?.fallbackBranches, [{ group: 'workspace-demo', value: 'system' }])

    for (const stepId of sidebarStepIds) {
      const step = NewUserTour.steps.find((candidate) => candidate.id === stepId)
      assert.equal(step, undefined)
    }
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

  void test('ships only the latest onboarding content version', () => {
    assert.equal(NewUserTour.version, 23)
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
