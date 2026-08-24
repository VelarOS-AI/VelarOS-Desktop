import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { SystemModOverview, SystemModStatus } from '@velaros/ipc'

import { WebAgentBridgeModId } from '@mods/web-agent-bridge/identity'
import { isWebAgentBridgeUiVisible } from '@mods/web-agent-bridge/renderer/webAgentBridgeUiVisibility.pure'

function createOverview(status: SystemModStatus, enabled = true): SystemModOverview {
  return {
    registryAvailable: true,
    degradedReason: null,
    generation: 1,
    bundled: [],
    packs: [
      {
        id: WebAgentBridgeModId,
        kind: 'system',
        visibility: 'user',
        displayName: '网页 Agent 桥',
        description: '',
        publisher: 'VelarOS',
        version: '0.8.1',
        enabled,
        provides: [],
        specifier: `bundled:${WebAgentBridgeModId}`,
        trust: enabled ? 'bundled-official' : '',
        status,
        activeAxes: [],
        absentAxes: [],
        unroutedAxes: [],
        contributionCount: 0,
        contributionsByAxis: {},
        reasons: [],
        settings: null,
        shellContributions: null,
        grantedPermissions: [],
      },
    ],
  }
}

void describe('web agent bridge renderer visibility', () => {
  void test('shows the footer entry only while its Mod is active', () => {
    assert.equal(isWebAgentBridgeUiVisible(createOverview('active')), true)
    assert.equal(isWebAgentBridgeUiVisible(createOverview('partial')), true)
    assert.equal(isWebAgentBridgeUiVisible(createOverview('inactive', false)), false)
    assert.equal(isWebAgentBridgeUiVisible(createOverview('rejected')), false)
  })

  void test('fails closed before the Mod overview is available', () => {
    assert.equal(isWebAgentBridgeUiVisible(null), false)
  })
})
