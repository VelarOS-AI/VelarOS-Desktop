import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  DesktopConfigurableBundledModIds,
  desktopModReleaseProfile,
  listPublishedDesktopOptionalModIds,
  parseDesktopModReleaseProfile,
} from '../../../../src/shared/mods/DesktopModReleaseProfile'

void describe('Desktop Mod release profile', () => {
  void test('keeps the committed profile explicit for every configurable official Mod', () => {
    assert.deepEqual(Object.keys(desktopModReleaseProfile.mods), [
      ...DesktopConfigurableBundledModIds,
    ])
    assert.deepEqual(listPublishedDesktopOptionalModIds(), [])
  })

  void test('rejects missing, unknown, and non-boolean Mod decisions', () => {
    assert.throws(
      () =>
        parseDesktopModReleaseProfile({
          schemaVersion: 1,
          mods: {},
        }),
      /缺失：velaros\.flagged-tasks/u
    )
    assert.throws(
      () =>
        parseDesktopModReleaseProfile({
          schemaVersion: 1,
          mods: {
            ...Object.fromEntries(DesktopConfigurableBundledModIds.map((id) => [id, false])),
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
            ...Object.fromEntries(DesktopConfigurableBundledModIds.map((id) => [id, false])),
            'velaros.flagged-tasks': 'false',
          },
        }),
      /velaros\.flagged-tasks 必须是 boolean/u
    )
  })
})
