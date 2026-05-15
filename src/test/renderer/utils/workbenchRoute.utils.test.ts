import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  getStandaloneWorkbenchProjectId,
  isStandaloneWorkbenchRoute,
} from '../../../renderer/src/utils/workbench/workbenchRoute.utils'

test('standalone workbench route is detected only for the standalone workbench window', () => {
  assert.equal(isStandaloneWorkbenchRoute('/workbench', '?standalone=1&projectId=demo'), true)
  assert.equal(isStandaloneWorkbenchRoute('/workbench', '?projectId=demo'), false)
  assert.equal(isStandaloneWorkbenchRoute('/chat', '?standalone=1'), false)
})

test('standalone workbench project id is parsed from the route search params', () => {
  assert.equal(getStandaloneWorkbenchProjectId('?standalone=1&projectId=demo'), 'demo')
  assert.equal(getStandaloneWorkbenchProjectId('?standalone=1'), null)
})
