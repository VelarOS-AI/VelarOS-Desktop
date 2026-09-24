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
    assert.equal(dailyPluginIds.includes('computer-use'), true)

    for (const pluginIds of [dailyPluginIds, projectPluginIds, browserPluginIds]) {
      assert.equal(pluginIds.includes('widget'), false)
      assert.equal(pluginIds.includes('html-artifact'), false)
    }

    for (const pluginIds of [projectPluginIds, browserPluginIds]) {
      assert.equal(pluginIds.includes('office'), false)
      assert.equal(pluginIds.includes('office-document'), false)
      assert.equal(pluginIds.includes('computer-use'), false)
    }
  })

  void test('removes Office and Computer Use menu entries with their owning Mod or plugin', () => {
    const officeFeatures = DesktopPluginPromptFeatures.filter((feature) =>
      feature.startsWith('office')
    )
    const noneActive = getDesktopPromptFeaturesUnavailableForOwners({
      isModConnected: () => false,
      availablePluginIds: new Set(),
    })
    assert.deepEqual(noneActive, DesktopPluginPromptFeatures)

    assert.deepEqual(
      getDesktopPromptFeaturesUnavailableForOwners({
        isModConnected: (modId) => modId === OfficeModId,
        availablePluginIds: new Set(),
      }),
      ['computer-use']
    )
    assert.deepEqual(
      getDesktopPromptFeaturesUnavailableForOwners({
        isModConnected: () => false,
        availablePluginIds: new Set(['computeruse']),
      }),
      officeFeatures
    )
    assert.deepEqual(
      getDesktopPromptFeaturesUnavailableForOwners({
        isModConnected: (modId) => modId === OfficeModId,
        availablePluginIds: new Set(['computeruse']),
      }),
      []
    )
  })

  void test('registers Computer Use only while its plugin is available', () => {
    const unavailable = new Set(
      getDesktopPromptFeaturesUnavailableForOwners({
        isModConnected: () => false,
        availablePluginIds: new Set(['computeruse']),
      })
    )
    assert.equal(unavailable.has('computer-use'), false)
    assert.equal(DesktopPluginPromptFeatures.includes('computer-use'), true)
    assert.equal(normalizeDesktopPromptFeatures([]).includes('computer-use'), false)
  })
})
