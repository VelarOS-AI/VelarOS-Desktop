import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'

import { resolveHookEventAfterSequence } from '../../../../../../src/renderer/src/features/onboarding/model/hookEventCursor'
import {
  retreatTour,
  shouldAutoStartTour,
  startTour,
  tourStore,
} from '../../../../../../src/renderer/src/features/onboarding/model/tourController'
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
  dispatchOnboardingWorkspaceDemoSelected,
  OnboardingWorkspaceDemoSelectedEventName,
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

  void test('retreats to an explicit recoverable step instead of a closed transient menu', () => {
    resetTourStore()
    startTour(tour, steps)
    tourStore.setState({ stepIndex: 3 })

    retreatTour('model-menu-open')

    assert.equal(tourStore.getState().steps[tourStore.getState().stepIndex]?.id, 'model-menu-open')
    resetTourStore()
  })

  void test('fills every selectable topic grid without restoring multi-agent teaching', () => {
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

  void test('routes follow-up chat into an interactive full-conversation spotlight', () => {
    const expectedTargets = new Map([
      ['system-followup', { freeChatId: 'system-free-chat', nextStepId: 'workspace-spaces' }],
      ['project-followup', { freeChatId: 'project-free-chat', nextStepId: 'workspace-spaces' }],
      ['browser-followup', { freeChatId: 'browser-free-chat', nextStepId: 'browser-main-pane' }],
    ])

    for (const [followupId, targets] of expectedTargets) {
      const followup = NewUserTour.steps.find((step) => step.id === followupId)
      const freeChat = NewUserTour.steps.find((step) => step.id === targets.freeChatId)

      assert.equal(followup?.followupTargetStepId, targets.freeChatId)
      assert.equal(followup?.followupNextStepId, targets.nextStepId)
      assert.equal(freeChat?.anchorId, 'chat-conversation')
      assert.deepEqual(freeChat?.advance, { kind: 'next' })
    }
  })

  void test('prefers the right-side launcher and keeps the sidebar as a fallback path', () => {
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
    assert.deepEqual(launcher?.runtimeBranch, { group: 'workspace-entry', value: 'launcher' })

    for (const stepId of sidebarStepIds) {
      const step = NewUserTour.steps.find((candidate) => candidate.id === stepId)
      assert.deepEqual(step?.runtimeBranch, { group: 'workspace-entry', value: 'sidebar' })
    }

    const workspacePick = NewUserTour.steps.find((step) => step.id === 'workspace-pick')
    assert.deepEqual(workspacePick?.fallbackBranches, [
      { group: 'workspace-entry', value: 'sidebar' },
      { group: 'workspace-demo', value: 'system' },
    ])
  })

  void test('includes the workspace entry source in the selection event', () => {
    withTestWindow(() => {
      let detail: unknown = null
      const handleSelection = (event: Event): void => {
        detail = event instanceof CustomEvent ? event.detail : null
      }
      window.addEventListener(OnboardingWorkspaceDemoSelectedEventName, handleSelection)

      dispatchOnboardingWorkspaceDemoSelected(WorkspaceSpaceKind.Browser, 'launcher')

      window.removeEventListener(OnboardingWorkspaceDemoSelectedEventName, handleSelection)
      assert.deepEqual(detail, { space: WorkspaceSpaceKind.Browser, entry: 'launcher' })
    })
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
