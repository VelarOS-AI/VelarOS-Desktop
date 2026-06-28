/**
 * @test-meta
 * title: Debug panel store module ids
 * summary: Verifies IPC / backend request tab split and legacy network tab migration.
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

import {
  getDebugPanelWidthPx,
  isDebugSectionCollapsed,
  normalizeDebugModuleFilter,
  resolveDebugActiveModule,
  resetDebugPanelStore,
  setDebugActiveModule,
  setDebugPanelWidthPx,
  toggleDebugSectionCollapsed,
} from '../../../renderer/src/hooks/debug/debugPanelStore'

const TestDir = dirname(fileURLToPath(import.meta.url))
const DebugModuleSectionsPath = resolve(
  TestDir,
  '../../../renderer/src/components/debug/panel/DebugModuleSections.tsx'
)
const ChatDebugPanelPath = resolve(
  TestDir,
  '../../../renderer/src/components/debug/panel/ChatDebugPanel.tsx'
)

test('normalizeDebugModuleFilter maps legacy network tab to requests', () => {
  assert.equal(normalizeDebugModuleFilter('network'), 'requests')
})

test('normalizeDebugModuleFilter keeps ipc and requests module ids', () => {
  assert.equal(normalizeDebugModuleFilter('ipc'), 'ipc')
  assert.equal(normalizeDebugModuleFilter('requests'), 'requests')
})

test('resolveDebugActiveModule resolves split tabs independently', () => {
  assert.equal(resolveDebugActiveModule('ipc'), 'ipc')
  assert.equal(resolveDebugActiveModule('requests'), 'requests')
})

test('DebugModuleSections declares separate ipc and requests tabs', () => {
  const source = readFileSync(DebugModuleSectionsPath, 'utf8')

  assert.match(source, /'ipc',\s*\n\s*'requests',/u)
  assert.match(source, /case 'ipc':/u)
  assert.match(source, /case 'requests':/u)
  assert.doesNotMatch(source, /case 'network':/u)
})

test('debug panel UI state is isolated by session workspace context', () => {
  const alphaScope = { sessionId: 'session-a', workspaceContextId: 'ctx-alpha' }
  const betaScope = { sessionId: 'session-a', workspaceContextId: 'ctx-beta' }

  resetDebugPanelStore(alphaScope)
  resetDebugPanelStore(betaScope)

  setDebugActiveModule('ipc', alphaScope)
  setDebugActiveModule('requests', betaScope)
  toggleDebugSectionCollapsed('runtime', alphaScope)
  setDebugPanelWidthPx(620, alphaScope)

  assert.equal(resolveDebugActiveModule(normalizeDebugModuleFilter('ipc')), 'ipc')
  assert.equal(isDebugSectionCollapsed('runtime', alphaScope), false)
  assert.equal(isDebugSectionCollapsed('runtime', betaScope), true)
  assert.equal(getDebugPanelWidthPx(alphaScope), 620)
  assert.notEqual(getDebugPanelWidthPx(betaScope), 620)
})

test('debug panel components bind UI state to the active workspace scope', () => {
  const panelSource = readFileSync(ChatDebugPanelPath, 'utf8')
  const sectionsSource = readFileSync(DebugModuleSectionsPath, 'utf8')

  assert.match(panelSource, /useDebugPanelStore\(\{\s*sessionId,\s*workspaceContextId\s*\}\)/u)
  assert.match(sectionsSource, /useDebugPanelStore\(\{\s*sessionId,\s*workspaceContextId\s*\}\)/u)
})
