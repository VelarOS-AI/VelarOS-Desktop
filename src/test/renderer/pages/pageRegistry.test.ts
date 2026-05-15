import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  DefaultPagePath,
  getPageDefinition,
  getPageDefinitionForSessionKind,
  getVisibleNavigationPageDefinitions,
  PageDefinitions,
  PageIds,
  PagePathById,
} from '../../../renderer/src/config/pages.config'

test('page registry binds ids, paths, and session kind rules', () => {
  assert.deepEqual(
    PageDefinitions.map((definition) => definition.id),
    [...PageIds]
  )
  assert.equal(DefaultPagePath, '/chat')
  assert.equal(PagePathById.workbench, '/workbench')
  assert.equal(getPageDefinition('settings').labelKey, 'common.settings')
  assert.equal(getPageDefinitionForSessionKind('chat')?.id, 'chat')
  assert.equal(getPageDefinitionForSessionKind('dev')?.id, 'devConsole')
})

test('page registry filters dev-gated navigation outside Vite dev runtime', () => {
  const visiblePageIds = getVisibleNavigationPageDefinitions({ debugFeaturesEnabled: true }).map(
    (definition) => definition.id
  )

  assert.deepEqual(visiblePageIds, ['chat', 'workbench', 'memory', 'settings'])
})
