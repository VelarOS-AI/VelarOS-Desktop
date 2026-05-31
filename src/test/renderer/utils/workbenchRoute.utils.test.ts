/**
 * @test-meta
 * title: 路由工具函数
 * summary: 渲染层 · 工具函数工具函数：路由的纯函数逻辑、输入输出与边界条件。
 * area: renderer
 */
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
