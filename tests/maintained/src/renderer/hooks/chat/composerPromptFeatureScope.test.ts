import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { getUnavailablePromptFeaturesForWorkspace } from '@velaros-ai/core/constants/promptFeatures'
import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import { partitionComposerCapabilityOptions } from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/composer/buildChatInputComposerAddMenuProps'
import {
  applyPromptFeatureGroupSelection,
  buildAvailablePluginOptions,
} from '../../../../../../apps/desktop/src/renderer/src/hooks/chat/composer/useComposerPromptFeatures.pure'

function getAvailablePluginIds(workspaceSpace: WorkspaceSpaceKind): string[] {
  return buildAvailablePluginOptions(
    new Set(getUnavailablePromptFeaturesForWorkspace(workspaceSpace))
  ).map((option) => option.id)
}

void describe('composer prompt feature workspace scope', () => {
  void test('shows Office and Computer Use only in the daily workspace', () => {
    const dailyPluginIds = getAvailablePluginIds(WorkspaceSpaceKind.System)
    const projectPluginIds = getAvailablePluginIds(WorkspaceSpaceKind.Project)
    const browserPluginIds = getAvailablePluginIds(WorkspaceSpaceKind.Browser)

    assert.equal(dailyPluginIds.includes('office'), true)
    assert.equal(dailyPluginIds.includes('computer-use'), true)
    assert.equal(dailyPluginIds.includes('widget'), true)
    assert.equal(dailyPluginIds.includes('html-artifact'), true)

    for (const pluginIds of [projectPluginIds, browserPluginIds]) {
      assert.equal(pluginIds.includes('office'), false)
      assert.equal(pluginIds.includes('office-document'), false)
      assert.equal(pluginIds.includes('computer-use'), false)
      assert.equal(pluginIds.includes('widget'), true)
      assert.equal(pluginIds.includes('html-artifact'), true)
    }
  })

  void test('allows Widget and HTML Live Preview to stay enabled together', () => {
    const options = buildAvailablePluginOptions()
    const widget = options.find((option) => option.id === 'widget')
    const htmlArtifact = options.find((option) => option.id === 'html-artifact')
    assert.ok(widget)
    assert.ok(htmlArtifact)
    assert.notEqual(htmlArtifact.icon, widget.icon)

    assert.deepEqual(
      applyPromptFeatureGroupSelection({
        promptFeatures: ['html-artifact'],
        option: widget,
        enabled: true,
      }),
      ['html-artifact', 'widget']
    )
    assert.deepEqual(
      applyPromptFeatureGroupSelection({
        promptFeatures: ['widget'],
        option: htmlArtifact,
        enabled: true,
      }),
      ['html-artifact', 'widget']
    )
  })

  void test('puts visual presentation choices under Rendering instead of Plugins', () => {
    const partitioned = partitionComposerCapabilityOptions(buildAvailablePluginOptions())

    assert.deepEqual(
      partitioned.renderingOptions.map((option) => option.id),
      ['html-artifact', 'widget']
    )
    assert.equal(
      partitioned.pluginOptions.some(
        (option) => option.id === 'widget' || option.id === 'html-artifact'
      ),
      false
    )
    assert.equal(
      partitioned.pluginOptions.some((option) => option.id === 'office'),
      true
    )
  })
})
