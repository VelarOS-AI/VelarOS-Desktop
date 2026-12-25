import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  getTourAnchorScrollBlock,
  TourAnchorSelectors,
} from '../../../../../src/renderer/src/features/onboarding/model/tourAnchors'
import {
  advanceTour,
  getTourCurrentStep,
  leaveTourStage,
  requestTourStart,
  selectTourStage,
  startTour,
  tourStore,
} from '../../../../../src/renderer/src/features/onboarding/model/tourController'
import { readMessage } from '@/i18n/core/i18n.shared'
import { installedFeature } from '../../fixtures/desktopFeature'
import { DesktopFeatureIds } from '@/features/features/featureAvailability'
import { createNewUserTour } from '../../../../../src/renderer/src/features/onboarding/tours/newUserTour'

function plugin(id: string, enabled = true, installed = true) {
  return installedFeature(id, { enabled, installed, ...(!installed && { generation: null }) })
}
const NewUserTour = createNewUserTour(
  'pro',
  Object.values(DesktopFeatureIds).map((id) => plugin(id))
)

const RendererRoot = fileURLToPath(new URL('../../../../../src/renderer/src/', import.meta.url))

/** 渲染进程的源码与样式：引导在别的组件里留下的钩子（按步骤判断、事件收发）都在这里面找。 */
function readRendererSources(): Array<{ path: string; text: string }> {
  return readdirSync(RendererRoot, { recursive: true, encoding: 'utf8' })
    .filter((path) => /\.(?:ts|tsx|css)$/u.test(path))
    .map((path) => ({ path, text: readFileSync(`${RendererRoot}${path}`, 'utf8') }))
}

void describe('new user tour', () => {
  void test('keeps the stable first-run tour short and deterministic', () => {
    assert.equal(NewUserTour.id, 'new-user')
    assert.equal(NewUserTour.version, 59)
    assert.equal(NewUserTour.steps[0]?.titleKey, 'tour.welcomeTitle')
    assert.equal(NewUserTour.steps[0]?.stageMenu, true)
    assert.deepEqual(
      NewUserTour.steps.map((step) => step.id),
      [
        'welcome',
        'open-settings',
        'model-setup',
        'custom-address',
        'feature-center',
        'feature-people',
        'feature-computer',
        'talent-library',
        'feature-chat',
        'open-chat',
        'workbench-tools',
        'workbench-actions',
        'scheduled-tasks',
        'profile-feedback',
        'profile-invite',
      ]
    )
  })

  void test('Lite and Pro respect activation, installation and selectable generations', () => {
    const ids = DesktopFeatureIds
    const plugins = [
      plugin(ids.people, false),
      plugin(ids.computer, false, false),
      plugin(ids.project),
    ]
    const lite = createNewUserTour('lite', plugins)
    const keys = (tour: typeof lite) => tour.steps.map((step) => step.bodyKey)
    assert.deepEqual(lite.stages?.find((stage) => stage.id === 'features')?.stepIds, [
      'feature-center',
      'feature-people',
      'feature-computer',
      'feature-chat',
    ])
    assert.ok(keys(lite).includes('tour.litePluginsBody'))
    assert.ok(keys(lite).includes('tour.enablePeopleBody'))
    assert.ok(keys(lite).includes('tour.installComputerBody'))
    assert.ok(keys(lite).includes('tour.bindProjectBody'))
    assert.ok(!keys(lite).includes('tour.workspaceBrowserBody'))
    assert.ok(!keys(lite).includes('tour.tasksBody'))
    const changed = createNewUserTour('pro', [
      plugin(ids.people, false),
      plugin(ids.computer, false),
    ])
    assert.ok(keys(changed).includes('tour.enableComputerBody'))
    assert.ok(!keys(changed).includes('tour.choosePluginBody'))
    assert.ok(!keys(changed).includes('tour.talentLibraryBody'))
    assert.ok(
      keys(createNewUserTour('lite', [plugin(ids.computer)])).includes('tour.useComputerBody')
    )
    assert.equal(readMessage('zh-CN', 'common.chat'), '工作')
    assert.equal(readMessage('zh-CN', 'tour.stageWorkspaceTitle'), '工作台')
    for (const key of ['settings.tabFeatures', 'chat.composerFeatures'] as const) {
      assert.equal(readMessage('zh-CN', key), '插件')
      assert.equal(readMessage('en-US', key), 'Plugins')
    }
  })

  void test('the shared composer uses Desktop plugin labels in both languages', () => {
    for (const key of [
      'chat.composerAddMenu',
      'chat.composerFeatureCount',
      'chat.composerSlashFeatureHeader',
    ] as const) {
      assert.match(readMessage('zh-CN', key), /插件/u)
      assert.match(readMessage('en-US', key), /plugins/i)
    }
    assert.match(readMessage('zh-CN', 'chat.composerFeatureCount'), /\{count\}/u)
  })

  void test('lets users choose a stage and returns to the topic menu afterward', () => {
    requestTourStart('')
    startTour(NewUserTour, NewUserTour.steps)

    assert.equal(getTourCurrentStep(tourStore.getState())?.id, 'welcome')
    assert.equal(getTourCurrentStep(tourStore.getState())?.stageMenu, true)

    selectTourStage('features')
    const featureStep = getTourCurrentStep(tourStore.getState())!
    assert.equal(featureStep.id, 'feature-center')
    assert.deepEqual(featureStep.location, { page: 'settings', settingsTab: 'features' })
    assert.equal(TourAnchorSelectors[featureStep.anchorId!], '[data-tour-id="feature-filters"]')
    assert.match(readMessage('zh-CN', featureStep.bodyKey), /Pro/u)
    for (const id of ['feature-people', 'feature-computer', 'talent-library', 'feature-chat']) {
      advanceTour()
      assert.equal(getTourCurrentStep(tourStore.getState())?.id, id)
    }
    advanceTour()
    assert.equal(getTourCurrentStep(tourStore.getState())?.id, 'welcome')
    assert.deepEqual(tourStore.getState().visitedStageIds, ['features'])

    selectTourStage('model')
    assert.equal(getTourCurrentStep(tourStore.getState())?.id, 'open-settings')
    advanceTour()
    assert.equal(getTourCurrentStep(tourStore.getState())?.id, 'model-setup')

    advanceTour()
    assert.equal(getTourCurrentStep(tourStore.getState())?.id, 'custom-address')

    advanceTour()
    assert.equal(getTourCurrentStep(tourStore.getState())?.id, 'welcome')
    assert.deepEqual(tourStore.getState().visitedStageIds, ['features', 'model'])

    selectTourStage('workspace')
    advanceTour()
    const bindingsAnchor = getTourCurrentStep(tourStore.getState())?.anchorId
    advanceTour()
    const actionsAnchor = getTourCurrentStep(tourStore.getState())?.anchorId
    assert.equal(
      bindingsAnchor && TourAnchorSelectors[bindingsAnchor],
      '[data-tour-id="workbench-tools"]'
    )
    assert.equal(
      actionsAnchor && TourAnchorSelectors[actionsAnchor],
      '[data-tour-id="workbench-actions"]'
    )
    advanceTour()
    assert.equal(getTourCurrentStep(tourStore.getState())?.id, 'scheduled-tasks')
    advanceTour()
    assert.equal(getTourCurrentStep(tourStore.getState())?.id, 'welcome')

    selectTourStage('community')
    assert.equal(getTourCurrentStep(tourStore.getState())?.id, 'profile-feedback')
    leaveTourStage()
    assert.equal(getTourCurrentStep(tourStore.getState())?.id, 'welcome')
    assert.deepEqual(tourStore.getState().visitedStageIds, [
      'features',
      'model',
      'workspace',
      'community',
    ])

    requestTourStart('')
  })

  void test('groups configuration and profile guidance into selectable stages', () => {
    assert.deepEqual(
      NewUserTour.stages?.map((stage) => stage.id),
      ['model', 'features', 'workspace', 'community']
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
    assert.deepEqual(NewUserTour.steps.find((step) => step.id === 'profile-feedback')?.location, {
      page: 'profile',
    })
    assert.deepEqual(NewUserTour.steps.find((step) => step.id === 'profile-invite')?.location, {
      page: 'profile',
    })
    assert.equal(getTourAnchorScrollBlock('profile-feedback'), 'center')
    assert.equal(getTourAnchorScrollBlock('profile-invite'), 'center')
    assert.equal(getTourAnchorScrollBlock('model-provider-card'), 'nearest')
    assert.deepEqual(NewUserTour.steps.at(-1)?.location, { page: 'profile' })
  })

  void test('advances from the actual Settings navigation event', () => {
    assert.deepEqual(NewUserTour.steps.find((step) => step.id === 'open-settings')?.advance, {
      kind: 'event',
      eventName: 'velaros:onboarding-sidebar-page-selected',
      detailMatches: { page: 'settings' },
    })
    assert.equal(NewUserTour.steps.at(-1)?.anchorId, 'profile-invite')
  })

  void test('focuses the profile feedback actions instead of the software benefits card', () => {
    const profileSource = readFileSync(
      new URL('../../../../../src/renderer/src/pages/ProfilePage.tsx', import.meta.url),
      'utf8'
    )

    assert.match(
      profileSource,
      /<div className=\{styles\.accountActions\} data-tour-id="profile-feedback">/u
    )
    assert.doesNotMatch(profileSource, /<section data-tour-id="profile-feedback">/u)
  })

  void test('code keyed on a tour step names a step that a tour still has', () => {
    const stepIds = new Set(NewUserTour.steps.map((step) => step.id))
    // 步骤删掉之后，组件里 `dataset.tourStep === '…'` 的分支和样式里 `[data-tour-step='…']` 的规则
    // 不会报错，只会永远不成立；这里把它们和现有步骤对一遍。
    const stale = readRendererSources().flatMap(({ path, text }) =>
      [...text.matchAll(/tourStep\s*===?\s*'([^']+)'|data-tour-step=['"]([^'"]+)['"]/gu)]
        .map((match) => match[1] ?? match[2])
        .filter((stepId) => !stepIds.has(stepId))
        .map((stepId) => `${path}: ${stepId}`)
    )
    assert.deepEqual(stale, [])
  })

  void test('every onboarding event is both dispatched and listened to', () => {
    const sources = readRendererSources()
    const events = sources.find(({ path }) => path.endsWith('onboardingInteractionEvents.ts'))
    assert.ok(events)
    const eventNames = [...events.text.matchAll(/const (Onboarding\w+EventName)\b/gu)].map(
      (match) => match[1]
    )
    assert.ok(eventNames.length > 0)
    for (const eventName of eventNames) {
      const dispatch = new RegExp(`CustomEvent[^(]*\\(\\s*${eventName}\\b`, 'u')
      const listen = new RegExp(
        `addEventListener\\(\\s*${eventName}\\b|eventName: ${eventName}\\b`,
        'u'
      )
      // 监听方要么是引导步骤的 `advance.eventName`（TourHost 按它订阅），要么是组件自己订阅。
      assert.ok(
        sources.some(({ text }) => dispatch.test(text)),
        `${eventName} 没有人派发`
      )
      assert.ok(
        sources.some(({ path, text }) => path !== events.path && listen.test(text)),
        `${eventName} 没有人在听`
      )
    }
  })

  void test('keeps the optional stage list snapshot stable while no tour is running', () => {
    const hostSource = readFileSync(
      new URL(
        '../../../../../src/renderer/src/features/onboarding/components/TourHost.tsx',
        import.meta.url
      ),
      'utf8'
    )

    assert.match(hostSource, /const EmptyTourStages:/u)
    assert.match(hostSource, /const stages = tour\?\.stages \?\? EmptyTourStages/u)
    assert.doesNotMatch(hostSource, /useTourStore\([^\n]+\?\? \[\]\)/u)
  })
})
