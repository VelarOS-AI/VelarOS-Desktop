import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import {
  advanceTour,
  getTourCurrentStep,
  leaveTourStage,
  requestTourStart,
  selectTourStage,
  startTour,
  tourStore,
} from '../../../../../../src/renderer/src/features/onboarding/model/tourController'
import { getTourAnchorScrollBlock } from '../../../../../../src/renderer/src/features/onboarding/model/tourAnchors'
import { NewUserTour } from '../../../../../../src/renderer/src/features/onboarding/tours/newUserTour'

void describe('new user tour', () => {
  void test('keeps the stable first-run tour short and deterministic', () => {
    assert.equal(NewUserTour.id, 'new-user')
    assert.equal(NewUserTour.version, 51)
    assert.equal(NewUserTour.steps[0]?.titleKey, 'tour.welcomeTitle')
    assert.equal(NewUserTour.steps[0]?.stageMenu, true)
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

  void test('lets users choose a stage and returns to the topic menu afterward', () => {
    requestTourStart('')
    startTour(NewUserTour, NewUserTour.steps)

    assert.equal(getTourCurrentStep(tourStore.getState())?.id, 'welcome')
    assert.equal(getTourCurrentStep(tourStore.getState())?.stageMenu, true)

    selectTourStage('model')
    assert.equal(getTourCurrentStep(tourStore.getState())?.id, 'open-settings')

    advanceTour()
    assert.equal(getTourCurrentStep(tourStore.getState())?.id, 'model-setup')

    advanceTour()
    assert.equal(getTourCurrentStep(tourStore.getState())?.id, 'welcome')
    assert.deepEqual(tourStore.getState().visitedStageIds, ['model'])

    selectTourStage('workspace')
    assert.equal(getTourCurrentStep(tourStore.getState())?.id, 'open-chat')
    leaveTourStage()
    assert.equal(getTourCurrentStep(tourStore.getState())?.id, 'welcome')
    assert.deepEqual(tourStore.getState().visitedStageIds, ['model', 'workspace'])

    requestTourStart('')
  })

  void test('groups configuration, workspace, and profile guidance into selectable stages', () => {
    assert.deepEqual(
      NewUserTour.stages?.map((stage) => stage.id),
      ['model', 'extensions', 'workspace', 'community']
    )
    for (const stage of NewUserTour.stages ?? []) {
      assert.deepEqual(
        NewUserTour.steps.filter((step) => step.stageId === stage.id).map((step) => step.id),
        stage.stepIds
      )
    }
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
    assert.equal(getTourAnchorScrollBlock('profile-feedback'), 'center')
    assert.equal(getTourAnchorScrollBlock('profile-invite'), 'center')
    assert.equal(getTourAnchorScrollBlock('model-provider-card'), 'nearest')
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

  void test('keeps the optional stage list snapshot stable while no tour is running', () => {
    const hostSource = readFileSync(
      new URL(
        '../../../../../../src/renderer/src/features/onboarding/components/TourHost.tsx',
        import.meta.url
      ),
      'utf8'
    )

    assert.match(hostSource, /const EmptyTourStages:/u)
    assert.match(hostSource, /const stages = tour\?\.stages \?\? EmptyTourStages/u)
    assert.doesNotMatch(hostSource, /useTourStore\([^\n]+\?\? \[\]\)/u)
  })
})
