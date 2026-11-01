import assert from 'node:assert/strict'
import { afterEach, beforeEach, describe, test } from 'node:test'

import {
  advanceTour,
  requestTourStart,
  shouldAutoStartTour,
  skipTour,
  startTour,
  tourStore,
} from '../../../../../src/renderer/src/features/onboarding/model/tourController'
import {
  hasTourBeenShown,
  markTourShown,
} from '../../../../../src/renderer/src/features/onboarding/model/tourProgressStore'
import { DesktopUpdateTour } from '../../../../../src/renderer/src/features/onboarding/tours/desktopUpdateTour'
import { NewUserTour } from '../../../../../src/renderer/src/features/onboarding/tours/newUserTour'

const StorageKey = 'velaros.onboarding.tour.v1'
const values = new Map<string, string>()
const originalWindow = Object.getOwnPropertyDescriptor(globalThis, 'window')

function seed(records: Record<string, unknown>): void {
  values.set(StorageKey, JSON.stringify({ records }))
}

beforeEach(() => {
  values.clear()
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      localStorage: {
        getItem: (key: string): string | null => values.get(key) ?? null,
        setItem: (key: string, value: string): void => {
          values.set(key, value)
        },
        removeItem: (key: string): void => {
          values.delete(key)
        },
      },
    },
  })
  requestTourStart('')
})

afterEach(() => {
  requestTourStart('')
  if (originalWindow) Object.defineProperty(globalThis, 'window', originalWindow)
  else Reflect.deleteProperty(globalThis, 'window')
})

void describe('onboarding upgrade persistence', () => {
  void test('shows first-run guidance for a fresh profile and records it before completion', () => {
    assert.equal(shouldAutoStartTour(NewUserTour), true)
    assert.equal(shouldAutoStartTour(DesktopUpdateTour), true)
    markTourShown(NewUserTour)
    requestTourStart('')
    assert.equal(shouldAutoStartTour(NewUserTour), false)
    assert.equal(shouldAutoStartTour({ ...NewUserTour, version: NewUserTour.version + 1 }), false)
    assert.equal(shouldAutoStartTour(DesktopUpdateTour), true)
  })

  for (const status of ['shown', 'completed', 'skipped']) {
    void test(`keeps legacy new-user ${status} across content upgrades and downgrades`, () => {
      seed({ 'new-user': { version: 1, status, finishedAt: 123 } })
      const before = values.get(StorageKey)
      assert.equal(shouldAutoStartTour(NewUserTour), false)
      assert.equal(hasTourBeenShown({ ...NewUserTour, version: 999 }), true)
      assert.equal(hasTourBeenShown({ ...NewUserTour, version: 0 }), true)
      assert.equal(values.get(StorageKey), before)
    })

    void test(`recognizes legacy version-scoped update ${status} without showing it again`, () => {
      const legacy = { version: 1, status, finishedAt: 123 }
      seed({ 'desktop-update:0.1.0': legacy })
      assert.equal(DesktopUpdateTour.id, 'desktop-update')
      assert.equal(shouldAutoStartTour(DesktopUpdateTour), false)
      assert.equal(shouldAutoStartTour(NewUserTour), true)
      // The next normal write persists the normalized id, without deleting rollback data.
      markTourShown(NewUserTour)
      const saved = JSON.parse(values.get(StorageKey)!)
      assert.deepEqual(saved.records['desktop-update'], legacy)
      assert.deepEqual(saved.records['desktop-update:0.1.0'], legacy)
      requestTourStart('')
      assert.equal(shouldAutoStartTour({ ...DesktopUpdateTour, version: 2 }), false)
    })
  }

  void test('preserves the canonical record when old and new ids coexist', () => {
    const canonical = { version: 1, status: 'completed', finishedAt: 456 }
    seed({
      'desktop-update': canonical,
      'desktop-update:0.1.0': { version: 1, status: 'shown', finishedAt: 123 },
    })
    markTourShown(NewUserTour)
    assert.deepEqual(JSON.parse(values.get(StorageKey)!).records['desktop-update'], canonical)
  })

  void test('ignores malformed records without hiding first-run guidance', () => {
    seed({
      'new-user': { version: 1, status: 'invalid' },
      'desktop-update:0.1.0': { version: '1', status: 'completed' },
    })
    assert.equal(shouldAutoStartTour(NewUserTour), true)
    assert.equal(shouldAutoStartTour(DesktopUpdateTour), true)
    values.set(StorageKey, JSON.stringify({ records: null }))
    assert.equal(shouldAutoStartTour(NewUserTour), true)
  })

  void test('keeps manual replay available after skipping, and completion stays persisted', () => {
    startTour(NewUserTour, NewUserTour.steps)
    skipTour()
    assert.equal(shouldAutoStartTour(NewUserTour), false)
    assert.equal(JSON.parse(values.get(StorageKey)!).records['new-user'].status, 'skipped')
    requestTourStart(NewUserTour.id)
    assert.equal(tourStore.getState().requestedTourId, NewUserTour.id)
    startTour(NewUserTour, [NewUserTour.steps[0]!])
    assert.equal(tourStore.getState().status, 'running')
    advanceTour()
    assert.equal(tourStore.getState().status, 'idle')
    assert.equal(JSON.parse(values.get(StorageKey)!).records['new-user'].status, 'completed')
    assert.equal(shouldAutoStartTour({ ...NewUserTour, version: 999 }), false)
  })
})
