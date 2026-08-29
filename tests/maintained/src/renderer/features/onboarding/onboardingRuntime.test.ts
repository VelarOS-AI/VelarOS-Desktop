import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { NewUserTour } from '../../../../../../src/renderer/src/features/onboarding/tours/newUserTour'

void describe('new user tour', () => {
  void test('keeps the stable first-run tour short and deterministic', () => {
    assert.equal(NewUserTour.id, 'new-user')
    assert.equal(NewUserTour.version, 45)
    assert.deepEqual(
      NewUserTour.steps.map((step) => step.id),
      ['welcome', 'workspace-groups', 'background-work', 'model-setup', 'plugins', 'mods']
    )
  })

  void test('uses direct product destinations without executing live tasks', () => {
    assert.deepEqual(NewUserTour.steps.at(-1)?.location, { page: 'mods' })
    assert.deepEqual(NewUserTour.steps.find((step) => step.id === 'model-setup')?.location, {
      page: 'settings',
      settingsTab: 'model',
      settingsFocus: 'provider',
    })
    assert.deepEqual(NewUserTour.steps.find((step) => step.id === 'plugins')?.location, {
      page: 'settings',
      settingsTab: 'plugins',
    })

    for (const step of NewUserTour.steps) {
      assert.equal(step.advance.kind, 'next')
    }
  })
})
