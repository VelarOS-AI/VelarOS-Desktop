import { createDesktopBundledAgentModSelection } from '../../../../../src/mods/catalog'
import { DesktopAgentModRuntime } from '../../../../../src/main/kernel/AgentModRuntime'
import { createDesktopAgentModPackReader } from '../../../../../src/main/kernel/storage/AgentModPackStore'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import { parseAgentModManifest } from '@velaros-ai/agent/protocol'

import { createMemoryBundledModDefinition, MemoryModId } from '../../../../../src/mods/memory'

void describe('Memory Mod registration', () => {
  void test('owns its tool, category, and skill bindings through one manifest', () => {
    const definition = createMemoryBundledModDefinition()
    const parsed = parseAgentModManifest(definition.manifest, {
      origin: definition.specifier,
    })

    assert.equal(parsed.ok, true)
    assert.equal(definition.id, MemoryModId)
    assert.deepEqual(definition.manifest.requiredAxes, ['tools', 'toolCategories', 'skills'])
    assert.deepEqual(
      definition.manifest.contributes.tools.map(({ name }) => name).sort(),
      Object.keys(definition.bindings.tools).sort()
    )
    assert.deepEqual(
      definition.manifest.contributes.skills.map(({ id }) => id).sort(),
      Object.keys(definition.bindings.skills).sort()
    )
    assert.deepEqual(
      definition.manifest.contributes.toolCategories.map(({ id }) => id).sort(),
      Object.keys(definition.bindings.toolCategories).sort()
    )
  })

  void test('gates automatic capture and recall with the same active Mod identity', () => {
    const memoryAssemblySource = readFileSync(
      new URL('../../../../../src/main/platform/bootstrap/assembly/memory.ts', import.meta.url),
      'utf8'
    )
    const compositionSource = readFileSync(
      new URL('../../../../../src/main/platform/bootstrap/assembly/Composition.ts', import.meta.url),
      'utf8'
    )

    assert.match(
      memoryAssemblySource,
      /isEnabled:\s*\(\) => deps\.isModActive\(\) && configService\.systemConfig\.memory\.enabled/u
    )
    assert.match(
      compositionSource,
      /isModActive:\s*\(\) =>\s*agentModRuntimeRef\.current\?\.isModActive\(MemoryModId\) === true/u
    )
  })
})

void test('bundled scopes activate before memory and external task modules stay outside the release', async () => {
  const selection = createDesktopBundledAgentModSelection({ includeDevelopmentMarketMods: false })
  const runtime = new DesktopAgentModRuntime({
    versions: { velarosVersion: '0.3.0', agentApiVersion: '1.0.0', shellVersion: '1.0.0' },
    reader: createDesktopAgentModPackReader(selection.runtimePacks),
  })
  const overview = await runtime.assemble({
    packs: selection.bundledPacks.map((pack) => ({
      id: pack.id,
      version: pack.manifest.version,
      enabled: true,
      provides: [],
      specifier: pack.specifier,
      kind: 'bundled',
      trust: 'bundled-official',
    })),
  })
  assert.deepEqual(
    overview.mods.filter((mod) => mod.status === 'rejected'),
    []
  )
  assert.equal(runtime.isModActive(MemoryModId), true)
  for (const id of ['velaros.scheduled-tasks', 'velaros.flagged-tasks'])
    assert.equal(
      selection.runtimePacks.some((pack) => pack.id === id),
      false
    )
})
