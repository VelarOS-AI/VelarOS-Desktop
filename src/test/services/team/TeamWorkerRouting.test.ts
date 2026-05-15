import assert from 'node:assert/strict'

import { test } from 'bun:test'

import {
  mapTeamWorkerRole,
  mapTeamWorkerRouteCategory,
} from '@velaros/agent-runtime'

test('browser team worker routes to the isolated browser role', () => {
  assert.equal(mapTeamWorkerRole('browser'), 'browser')
  assert.equal(mapTeamWorkerRouteCategory('browser'), 'browser')
})
