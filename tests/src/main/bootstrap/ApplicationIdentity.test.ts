import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import {
  installedElectronUserData,
  resolveAppDisplayName,
} from '../../../../src/main/utils/application'

void describe('application identity', () => {
  void test('distinguishes development from the packaged application', () => {
    assert.equal(resolveAppDisplayName(true), 'VelarOS')
    assert.equal(resolveAppDisplayName(false), 'VelarOS Desktop Dev')
  })
})

void test('shares the historical Electron storage identity across editions and preserves an explicit user-data-dir', () => {
  for (const override of ['', '/custom/profile']) {
    let display = 'VelarOS'
    let calls = 0
    const resolve = installedElectronUserData({
      getName: () => display,
      setName: (name) => {
        display = name
      },
      getPath: () => {
        calls++
        return override || `/appData/${display}`
      },
    })
    assert.equal(resolve(), override || '/appData/VelarOS Desktop')
    assert.equal(display, 'VelarOS')
    assert.equal(resolve(), override || '/appData/VelarOS Desktop')
    assert.equal(calls, 1)
  }
})
