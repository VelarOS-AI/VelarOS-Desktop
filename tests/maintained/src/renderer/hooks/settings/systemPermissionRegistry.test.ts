import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import type { SystemModOverview, SystemModPackDescriptor } from '@velaros/ipc'

import { collectRegisteredSystemPermissionIds } from '../../../../../../src/renderer/src/hooks/settings/systemPermissionRegistry'

function createPack(
  declaredPermissions: readonly string[],
  status: SystemModPackDescriptor['status'] = 'active'
): SystemModPackDescriptor {
  return {
    id: 'test.permission-owner',
    kind: 'system',
    displayName: 'Permission owner',
    visibility: 'user',
    description: '',
    publisher: '',
    version: '1.0.0',
    enabled: status === 'active' || status === 'partial',
    provides: [],
    specifier: '',
    trust: 'bundled-official',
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
    declaredPermissions,
  }
}

function createOverview(packs: readonly SystemModPackDescriptor[]): SystemModOverview {
  return {
    registryAvailable: true,
    degradedReason: null,
    packs,
    bundled: [],
    generation: 1,
  }
}

void describe('system permission registry', () => {
  void test('merges duplicate Mod and plugin registrations into one permission id', () => {
    const permissions = collectRegisteredSystemPermissionIds({
      modOverview: createOverview([createPack(['screen:capture', 'input:control'])]),
      pluginPermissions: new Set(['screenRecording', 'accessibility']),
    })

    assert.deepEqual([...permissions], [
      'microphone',
      'notification',
      'screenRecording',
      'accessibility',
    ])
  })

  void test('does not register permissions declared by an inactive Mod', () => {
    const permissions = collectRegisteredSystemPermissionIds({
      modOverview: createOverview([createPack(['screen:capture'], 'inactive')]),
      pluginPermissions: new Set(),
    })

    assert.equal(permissions.has('screenRecording'), false)
  })
})
