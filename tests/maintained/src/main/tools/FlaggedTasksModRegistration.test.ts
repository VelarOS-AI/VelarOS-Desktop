import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import {
  createFlaggedTasksBundledModDefinition,
  FlaggedTasksModId,
} from '../../../../../src/mods/flagged-tasks'

void describe('Flagged Tasks Mod registration', () => {
  void test('declares and binds task:flag exclusively through the Mod surface', () => {
    const definition = createFlaggedTasksBundledModDefinition()

    assert.equal(definition.id, FlaggedTasksModId)
    assert.equal(definition.defaultEnabled, true)
    assert.deepEqual(definition.manifest.requiredAxes, ['tools'])
    assert.deepEqual(definition.manifest.permissions, ['agent:execute'])
    assert.deepEqual(
      definition.manifest.contributes.tools.map(({ name }) => name),
      ['task:flag']
    )
    assert.deepEqual(Object.keys(definition.bindings.tools), ['task:flag'])
    assert.equal(definition.manifest.contributes.tools[0]?.categoryId, 'interaction')
  })

  void test('keeps tool, IPC and conversation card implementations out of Host registries', () => {
    const builtinCollection = readFileSync(
      new URL('../../../../../src/main/tools/collections/builtin/Collection.ts', import.meta.url),
      'utf8'
    )
    const ipcAdapters = readFileSync(
      new URL('../../../../../src/main/bootstrap/IpcAdapters.ts', import.meta.url),
      'utf8'
    )
    const conversationSlots = readFileSync(
      new URL(
        '../../../../../src/renderer/src/runtime/conversation/desktopConversationRenderSlots.tsx',
        import.meta.url
      ),
      'utf8'
    )

    assert.doesNotMatch(builtinCollection, /FlagTask\.tool|flagTaskTools|task:flag/u)
    assert.doesNotMatch(ipcAdapters, /FlaggedTaskIpc|id:\s*['"]flagged-task['"]/u)
    assert.doesNotMatch(conversationSlots, /import .*FlaggedTaskSuggestionCard/u)
    assert.match(conversationSlots, /flaggedTaskSuggestion:\s*\(\)\s*=>\s*null/u)
  })
})
