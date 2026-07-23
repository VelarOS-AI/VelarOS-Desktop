import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  resolveSidebarSessionRunIndicator,
  shouldShowSidebarSessionRunIndicator,
  type SidebarSessionRunIndicatorInput,
} from '../../../../../../../apps/desktop/src/renderer/src/components/shell/sidebar/sidebarSessionRunIndicator.pure'
import { readSidebarRunIndicatorFeatureActivatedAt } from '../../../../../../../apps/desktop/src/renderer/src/components/shell/sidebar/sidebarSessionRunIndicatorStore'

const BaseInput: SidebarSessionRunIndicatorInput = {
  interactionState: 'idle',
  runtimeStatus: 'idle',
  lastRunStartedAt: 100,
  lastRunFinishedAt: null,
  updatedAt: 200,
}

void describe('sidebar session run indicator', () => {
  void test('maps live, blocked, completed, and failed sessions to the requested tones', () => {
    assert.equal(
      resolveSidebarSessionRunIndicator({
        ...BaseInput,
        interactionState: 'running',
        runtimeStatus: 'running',
      })?.tone,
      'running'
    )
    assert.equal(
      resolveSidebarSessionRunIndicator({
        ...BaseInput,
        interactionState: 'awaiting-confirmation',
        runtimeStatus: 'awaiting-confirmation',
      })?.tone,
      'blocked'
    )
    assert.equal(
      resolveSidebarSessionRunIndicator({
        ...BaseInput,
        runtimeStatus: 'completed',
        lastRunFinishedAt: 300,
      })?.tone,
      'completed'
    )
    assert.equal(
      resolveSidebarSessionRunIndicator({
        ...BaseInput,
        runtimeStatus: 'failed',
        lastRunFinishedAt: 300,
      })?.tone,
      'failed'
    )
  })

  void test('keeps the active-run key stable across ordinary session updates', () => {
    const first = resolveSidebarSessionRunIndicator({
      ...BaseInput,
      interactionState: 'streaming',
      runtimeStatus: 'running',
      updatedAt: 200,
    })
    const next = resolveSidebarSessionRunIndicator({
      ...BaseInput,
      interactionState: 'streaming',
      runtimeStatus: 'running',
      updatedAt: 900,
    })

    assert.equal(first?.key, next?.key)
  })

  void test('hides viewed indicators and suppresses terminal runs older than feature activation', () => {
    const completed = resolveSidebarSessionRunIndicator({
      ...BaseInput,
      runtimeStatus: 'completed',
      lastRunFinishedAt: 300,
    })

    assert.equal(shouldShowSidebarSessionRunIndicator(completed, null, 200), true)
    assert.equal(shouldShowSidebarSessionRunIndicator(completed, null, 200, true), false)
    assert.equal(
      shouldShowSidebarSessionRunIndicator(completed, completed?.key ?? null, 200),
      false
    )
    assert.equal(shouldShowSidebarSessionRunIndicator(completed, null, 400), false)
  })

  void test('initializes the feature baseline without requiring browser storage', () => {
    assert.equal(readSidebarRunIndicatorFeatureActivatedAt(500), 500)
  })
})
