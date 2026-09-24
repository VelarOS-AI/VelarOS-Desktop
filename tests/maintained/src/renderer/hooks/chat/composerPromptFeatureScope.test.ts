import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  DesktopPluginPromptFeatures,
  normalizeDesktopPromptFeatures,
} from '@shared/capabilities/DesktopPromptFeatures'

import { getUnavailableDesktopPromptFeaturesForScope } from '../../../../../../src/renderer/src/runtime/conversation/desktopPromptFeaturePolicy'

void describe('composer prompt feature workspace scope', () => {
  void test('keeps built-in renderers out of every menu', () => {
    for (const space of [
      WorkspaceSpaceKind.System,
      WorkspaceSpaceKind.Project,
      WorkspaceSpaceKind.Browser,
    ]) {
      const unavailable = new Set(getUnavailableDesktopPromptFeaturesForScope(space))
      const selectable = DesktopPluginPromptFeatures.filter((feature) => !unavailable.has(feature))
      assert.equal(selectable.includes('widget'), false)
      assert.equal(selectable.includes('html-artifact'), false)
    }
  })

  void test('strips retired capability entries from stored sessions', () => {
    for (const retired of ['computer-use', 'office', 'office-document', 'office-pdf-edit']) {
      assert.equal(normalizeDesktopPromptFeatures([retired]).includes(retired), false)
    }
  })
})
