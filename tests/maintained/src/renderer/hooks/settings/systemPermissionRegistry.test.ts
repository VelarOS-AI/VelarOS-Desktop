import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { collectRegisteredSystemPermissionIds } from '../../../../../../src/renderer/src/hooks/settings/systemPermissionRegistry'

void describe('system permission registry', () => {
  void test('always registers the host permissions', () => {
    const permissions = collectRegisteredSystemPermissionIds({ pluginPermissions: new Set() })

    assert.deepEqual([...permissions], ['microphone', 'notification'])
  })

  void test('merges plugin registrations into one row per permission id', () => {
    const permissions = collectRegisteredSystemPermissionIds({
      pluginPermissions: new Set(['screenRecording', 'accessibility', 'microphone']),
    })

    assert.deepEqual([...permissions], [
      'microphone',
      'notification',
      'screenRecording',
      'accessibility',
    ])
  })
})
