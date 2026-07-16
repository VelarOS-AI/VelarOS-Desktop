import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  retreatTour,
  startTour,
  tourStore,
} from '../../../../../../src/renderer/src/features/onboarding/model/tourController'
import { resolveHookEventAfterSequence } from '../../../../../../src/renderer/src/features/onboarding/model/hookEventCursor'
import type {
  TourDefinition,
  TourStepDefinition,
} from '../../../../../../src/renderer/src/features/onboarding/model/tourTypes'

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
})
