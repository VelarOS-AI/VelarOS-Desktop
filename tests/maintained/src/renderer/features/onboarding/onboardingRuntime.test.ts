import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import { NewUserTour } from '../../../../../../src/renderer/src/features/onboarding/tours/newUserTour'

void describe('new user tour', () => {
  void test('keeps the stable first-run tour short and deterministic', () => {
    assert.equal(NewUserTour.id, 'new-user')
    assert.equal(NewUserTour.version, 50)
    assert.deepEqual(
      NewUserTour.steps.map((step) => step.id),
      [
        'welcome',
        'open-settings',
        'model-setup',
        'plugins',
        'open-mod-menu',
        'open-mods',
        'mods',
        'open-chat',
        'workspace-picker',
        'workspace-island',
        'profile-feedback',
        'profile-invite',
      ]
    )
  })

  void test('walks through configuration and a workspace before ending on the profile page', () => {
    assert.deepEqual(NewUserTour.steps.find((step) => step.id === 'open-settings')?.location, {
      page: 'chat',
    })
    assert.deepEqual(NewUserTour.steps.find((step) => step.id === 'model-setup')?.location, {
      page: 'settings',
      settingsTab: 'model',
      settingsFocus: 'provider',
    })
    assert.deepEqual(NewUserTour.steps.find((step) => step.id === 'plugins')?.location, {
      page: 'settings',
      settingsTab: 'plugins',
    })
    assert.deepEqual(NewUserTour.steps.find((step) => step.id === 'mods')?.location, {
      page: 'mods',
    })
    assert.deepEqual(NewUserTour.steps.find((step) => step.id === 'open-chat')?.location, {
      page: 'mods',
    })
    assert.equal(
      NewUserTour.steps.find((step) => step.id === 'mods')?.anchorId,
      'mod-configuration'
    )
    assert.deepEqual(NewUserTour.steps.find((step) => step.id === 'profile-feedback')?.location, {
      page: 'profile',
    })
    assert.deepEqual(NewUserTour.steps.find((step) => step.id === 'profile-invite')?.location, {
      page: 'profile',
    })
    assert.deepEqual(NewUserTour.steps.find((step) => step.id === 'workspace-picker')?.location, {
      page: 'chat',
    })
    assert.deepEqual(NewUserTour.steps.at(-1)?.location, { page: 'profile' })
  })

  void test('advances from the actual Settings, Mod entry, and workspace events', () => {
    assert.deepEqual(NewUserTour.steps.find((step) => step.id === 'open-settings')?.advance, {
      kind: 'event',
      eventName: 'velaros:onboarding-sidebar-page-selected',
      detailMatches: { page: 'settings' },
    })
    assert.deepEqual(NewUserTour.steps.find((step) => step.id === 'workspace-picker')?.advance, {
      kind: 'event',
      eventName: 'velaros:onboarding-workspace-demo-selected',
    })
    assert.deepEqual(NewUserTour.steps.find((step) => step.id === 'open-chat')?.advance, {
      kind: 'event',
      eventName: 'velaros:onboarding-sidebar-page-selected',
      detailMatches: { page: 'chat' },
    })
    assert.deepEqual(NewUserTour.steps.find((step) => step.id === 'open-mod-menu')?.advance, {
      kind: 'event',
      eventName: 'velaros:onboarding-sidebar-account-menu-opened',
    })
    assert.deepEqual(NewUserTour.steps.find((step) => step.id === 'open-mods')?.advance, {
      kind: 'event',
      eventName: 'velaros:onboarding-sidebar-page-selected',
      detailMatches: { page: 'mods' },
    })

    assert.equal(
      NewUserTour.steps.find((step) => step.id === 'workspace-island')?.anchorId,
      'workspace-dock'
    )
    assert.equal(NewUserTour.steps.at(-1)?.anchorId, 'profile-invite')
  })

  void test('focuses the profile feedback actions instead of the software benefits card', () => {
    const profileSource = readFileSync(
      new URL('../../../../../../src/renderer/src/pages/ProfilePage.tsx', import.meta.url),
      'utf8'
    )

    assert.match(
      profileSource,
      /<div className=\{styles\.accountActions\} data-tour-id="profile-feedback">/u
    )
    assert.doesNotMatch(profileSource, /<section data-tour-id="profile-feedback">/u)
  })
})
