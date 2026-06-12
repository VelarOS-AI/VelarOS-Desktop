/**
 * @test-meta
 * title: agent surface 组合器能力
 * summary: 按 surface 解析「+」菜单可见性，并验证旧会话参数能力不回潮。
 * area: renderer
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveAgentSurfaceComposerCapabilities } from '../../../../renderer/src/features/agentSurface/models/agentSurfaceComposerCapabilities'

test('main chat surface keeps full composer capabilities without deleted session knobs', () => {
  assert.equal(Object.hasOwn(resolveAgentSurfaceComposerCapabilities(null), 'pureChat'), false)
  assert.equal(Object.hasOwn(resolveAgentSurfaceComposerCapabilities(null), 'webSearch'), false)
  assert.equal(Object.hasOwn(resolveAgentSurfaceComposerCapabilities(null), 'runProfile'), false)
})

test('dev workbench keeps chat controls without pure chat capability branching', () => {
  const capabilities = resolveAgentSurfaceComposerCapabilities('dev-workbench')

  assert.equal(Object.hasOwn(capabilities, 'pureChat'), false)
  assert.equal(Object.hasOwn(capabilities, 'webSearch'), false)
  assert.equal(Object.hasOwn(capabilities, 'runProfile'), false)
  assert.equal(capabilities.goalMode, true)
  assert.equal(capabilities.orchestrator, true)
})

test('memory manager keeps its reduced composer capability set', () => {
  const capabilities = resolveAgentSurfaceComposerCapabilities('memory-manager')

  assert.equal(Object.hasOwn(capabilities, 'pureChat'), false)
  assert.equal(Object.hasOwn(capabilities, 'webSearch'), false)
  assert.equal(capabilities.orchestrator, false)
  assert.equal(Object.hasOwn(capabilities, 'runProfile'), false)
  assert.equal(Object.hasOwn(capabilities, 'permissions'), false)
})
