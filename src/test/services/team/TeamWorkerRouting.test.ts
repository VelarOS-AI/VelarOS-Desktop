/**
 * @test-meta
 * title: 团队工作者路由
 * summary: 服务 · 团队：验证团队工作者路由的核心行为与回归场景。
 * area: services
 */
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
