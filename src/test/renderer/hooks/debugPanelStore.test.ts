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
  normalizeDebugModuleFilter,
  resolveDebugActiveModule,
} from '../../../renderer/src/hooks/debug/debugPanelStore'

const TestDir = dirname(fileURLToPath(import.meta.url))
const DebugModuleSectionsPath = resolve(
  TestDir,
  '../../../renderer/src/components/debug/panel/DebugModuleSections.tsx'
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
