import assert from 'node:assert/strict'
import { test } from 'node:test'

import { DefaultPageId } from '@/pages/registry/pageRegistry'
import { getPageIdFromPath } from '@/utils/app/layout.utils'

void test('page routing matches complete path segments and nested paths', () => {
  assert.equal(getPageIdFromPath('/tasks/running'), 'tasks')
  assert.equal(getPageIdFromPath('/account/token-usage/details'), 'token-usage')
  assert.equal(getPageIdFromPath('/tasks-archive'), DefaultPageId)
})

void test('page routing normalizes the incoming path and uses the same default for unknown URLs', () => {
  assert.equal(getPageIdFromPath('account/profile///'), 'profile')
  assert.equal(getPageIdFromPath('/settings/'), 'settings')
  for (const path of ['', '/', '/missing']) assert.equal(getPageIdFromPath(path), DefaultPageId)
})
