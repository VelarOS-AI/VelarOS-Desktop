/**
 * @test-meta
 * title: agent surface 组合器能力
 * summary: 按 surface 解析「+」菜单可见性，纯净聊天仅主聊天页
 * area: renderer
 */
import '../../../../shared/extensions'

import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { resolveAgentSurfaceComposerCapabilities } from '../../../../renderer/src/features/agentSurface/models/agentSurfaceComposerCapabilities'

test('main chat surface keeps full composer capabilities including pure chat', () => {
  assert.equal(resolveAgentSurfaceComposerCapabilities(null).pureChat, true)
  assert.equal(resolveAgentSurfaceComposerCapabilities('chat').pureChat, true)
  assert.equal(resolveAgentSurfaceComposerCapabilities(null).runProfile, true)
  assert.equal(resolveAgentSurfaceComposerCapabilities(null).webSearch, true)
})

test('dev workbench hides pure chat while keeping other chat controls', () => {
  const capabilities = resolveAgentSurfaceComposerCapabilities('dev-workbench')

  assert.equal(capabilities.pureChat, false)
  assert.equal(capabilities.webSearch, true)
  assert.equal(capabilities.runProfile, true)
  assert.equal(capabilities.goalMode, true)
  assert.equal(capabilities.orchestrator, true)
})

test('memory manager keeps its reduced composer capability set', () => {
  const capabilities = resolveAgentSurfaceComposerCapabilities('memory-manager')

  assert.equal(capabilities.pureChat, false)
  assert.equal(capabilities.webSearch, false)
  assert.equal(capabilities.orchestrator, false)
  assert.equal(capabilities.runProfile, false)
  assert.equal(capabilities.permissions, true)
})
