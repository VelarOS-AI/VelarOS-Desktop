import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'
import {
  DesktopPluginPromptFeatures,
  getDesktopPromptFeaturesUnavailableForOwners,
  normalizeDesktopPromptFeatures,
} from '@shared/capabilities/DesktopPromptFeatures'
import { OfficeModId } from '@mods/office/identity'

import { getUnavailableDesktopPromptFeaturesForScope } from '../../../../../../src/renderer/src/runtime/conversation/desktopPromptFeaturePolicy'

function getAvailablePluginIds(workspaceSpace: WorkspaceSpaceKind): string[] {
  const unavailable = new Set(getUnavailableDesktopPromptFeaturesForScope(workspaceSpace))
  return DesktopPluginPromptFeatures.filter((feature) => !unavailable.has(feature))
}

void describe('composer prompt feature workspace scope', () => {
  void test('shows only user-selectable plugins and keeps built-in renderers out of every menu', () => {
    const dailyPluginIds = getAvailablePluginIds(WorkspaceSpaceKind.System)
    const projectPluginIds = getAvailablePluginIds(WorkspaceSpaceKind.Project)
    const browserPluginIds = getAvailablePluginIds(WorkspaceSpaceKind.Browser)

    assert.equal(dailyPluginIds.includes('office'), true)

    for (const pluginIds of [dailyPluginIds, projectPluginIds, browserPluginIds]) {
      assert.equal(pluginIds.includes('widget'), false)
      assert.equal(pluginIds.includes('html-artifact'), false)
    }

    for (const pluginIds of [projectPluginIds, browserPluginIds]) {
      assert.equal(pluginIds.includes('office'), false)
      assert.equal(pluginIds.includes('office-document'), false)
    }
  })

  void test('removes the Office menu entries with their owning Mod', () => {
    assert.deepEqual(
      getDesktopPromptFeaturesUnavailableForOwners({ isModConnected: () => false }),
      DesktopPluginPromptFeatures
    )
    assert.deepEqual(
      getDesktopPromptFeaturesUnavailableForOwners({
        isModConnected: (modId) => modId === OfficeModId,
      }),
      []
    )
  })

  void test('does not register Computer Use, and strips it from stored sessions', () => {
    assert.equal(DesktopPluginPromptFeatures.includes('computer-use'), false)
    assert.equal(normalizeDesktopPromptFeatures(['computer-use']).includes('computer-use'), false)
  })
})
