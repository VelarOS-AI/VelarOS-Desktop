import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  DesktopConfigurableBundledModIds,
  desktopModReleaseProfile,
  listPublishedDesktopOptionalModIds,
  parseDesktopModReleaseProfile,
} from '../../../../apps/desktop/src/shared/mods/DesktopModReleaseProfile'

void describe('Desktop Mod release profile', () => {
  void test('keeps the committed profile explicit for every configurable official Mod', () => {
    assert.deepEqual(Object.keys(desktopModReleaseProfile.mods), [
      ...DesktopConfigurableBundledModIds,
    ])
    assert.ok(listPublishedDesktopOptionalModIds().length > 0)
  })

  void test('rejects missing, unknown, and non-boolean Mod decisions', () => {
    assert.throws(
      () =>
        parseDesktopModReleaseProfile({
          schemaVersion: 1,
          mods: { 'velaros.browser': true, 'velaros.game': false },
        }),
      /缺失：velaros\.pet/u
    )
    assert.throws(
      () =>
        parseDesktopModReleaseProfile({
          schemaVersion: 1,
          mods: {
            'velaros.browser': true,
            'velaros.game': false,
            'velaros.pet': false,
            'velaros.unknown': true,
          },
        }),
      /未知：velaros\.unknown/u
    )
    assert.throws(
      () =>
        parseDesktopModReleaseProfile({
          schemaVersion: 1,
          mods: {
            'velaros.browser': true,
            'velaros.game': 'false',
            'velaros.pet': false,
          },
        }),
      /velaros\.game 必须是 boolean/u
    )
  })
})
