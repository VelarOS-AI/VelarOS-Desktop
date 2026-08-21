import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import {
  createWebSearchBundledModDefinition,
  WebResearchSkill,
} from '../../../../../src/mods/web-search/manifest'

void describe('Web Search Mod registration', () => {
  void test('declares and binds every tool and companion skill through the Mod surface', () => {
    const definition = createWebSearchBundledModDefinition()
    const declaredTools = definition.manifest.contributes.tools.map(({ name }) => name).sort()
    const boundTools = Object.keys(definition.bindings.tools).sort()
    const declaredSkills = definition.manifest.contributes.skills.map(({ id }) => id).sort()
    const boundSkills = Object.keys(definition.bindings.skills).sort()

    assert.deepEqual(declaredTools, ['web:read', 'web:search'])
    assert.deepEqual(declaredTools, boundTools)
    assert.deepEqual(declaredSkills, [WebResearchSkill.id])
    assert.deepEqual(declaredSkills, boundSkills)
    assert.deepEqual(definition.manifest.requiredAxes, ['tools', 'toolCategories', 'skills'])
    assert.deepEqual(definition.manifest.permissions, ['network'])
  })

  void test('keeps Web Search implementations out of the Host builtin provider', () => {
    const providerSource = readFileSync(
      new URL('../../../../../src/main/tools/BuiltinProvider.ts', import.meta.url),
      'utf8'
    )
    const collectionSource = readFileSync(
      new URL('../../../../../src/main/tools/ToolCollections.ts', import.meta.url),
      'utf8'
    )

    assert.doesNotMatch(providerSource, /createWebTools|categoryId\s*===\s*['"]web['"]/u)
    assert.doesNotMatch(collectionSource, /web:search|web:read/u)
    assert.match(collectionSource, /web:\s*\{\}/u)
  })
})
