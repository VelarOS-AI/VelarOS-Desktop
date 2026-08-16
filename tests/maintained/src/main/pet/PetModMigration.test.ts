import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { PetModOwnershipConfigMigration } from '../../../../../apps/desktop/src/main/config/migrations/ConfigMigration005PetModOwnership'
import { DesktopAgentModRuntime } from '../../../../../apps/desktop/src/main/kernel/AgentModRuntime'
import { createPetBundledModDefinition } from '../../../../../apps/desktop/src/main/pet/PetMod'
import {
  createDesktopAgentModPackReader,
  DesktopAgentModPackStore,
} from '../../../../../apps/desktop/src/main/storage/kernel/AgentModPackStore'
import { PetWindowStateStore } from '../../../../../apps/desktop/src/main/storage/pet/PetWindowStateStore'
import { PetModId, PetModSettingKey } from '../../../../../apps/desktop/src/shared/pet/PetMod'

void test('moves legacy pet settings into the pet mod shard without overwriting newer values', () => {
  const migrated = PetModOwnershipConfigMigration.migrate(
    {
      configSchemaVersion: 4,
      system: {
        proactiveCompanion: {
          enabled: false,
          voiceEnabled: true,
          globalCooldownMinutes: 45,
        },
        realtimeAudio: {
          enabled: true,
          provider: 'google',
          providers: { google: { voice: 'Kore' } },
        },
      },
      mods: {
        [PetModId]: {
          [PetModSettingKey.proactiveEnabled]: true,
        },
      },
    },
    { hasLegacyMemoryTreeData: () => false }
  )
  const shard = migrated.mods?.[PetModId]

  assert.equal(shard?.[PetModSettingKey.proactiveEnabled], true)
  assert.equal(shard?.[PetModSettingKey.proactiveVoiceEnabled], true)
  assert.equal(shard?.[PetModSettingKey.proactiveGlobalCooldownMinutes], 45)
  assert.equal(shard?.[PetModSettingKey.realtimeProvider], 'google')
  assert.equal(shard?.[PetModSettingKey.realtimeGoogleVoice], 'Kore')
  assert.equal(migrated.system?.proactiveCompanion?.enabled, false)
})

void test('keeps only legacy-enabled users active and never re-enables after the marker', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-pet-mod-migration-'))
  const packsRoot = join(root, 'mods')
  await mkdir(packsRoot, { recursive: true })
  try {
    const definition = createPetBundledModDefinition()
    const store = new DesktopAgentModPackStore(
      packsRoot,
      join(packsRoot, 'registry.json'),
      [definition],
      new Set([PetModId])
    )
    assert.equal((await store.list()).find((pack) => pack.id === PetModId)?.enabled, false)

    await store.migrateLegacyBundledActivation('pet-mod-ownership-v1', PetModId, true)
    assert.equal((await store.list()).find((pack) => pack.id === PetModId)?.enabled, true)

    const runtime = new DesktopAgentModRuntime({
      versions: { velarosVersion: '0.1.0', agentApiVersion: '0.1.0', shellVersion: '0.1.0' },
      reader: createDesktopAgentModPackReader([definition]),
    })
    await runtime.assemble({ packs: await store.list() })
    assert.equal(runtime.isModActive(PetModId), true)
    assert.equal(runtime.deactivate(PetModId), true)
    assert.equal(runtime.isModActive(PetModId), false)

    await store.setEnabled(PetModId, false)
    await store.migrateLegacyBundledActivation('pet-mod-ownership-v1', PetModId, true)
    assert.equal((await store.list()).find((pack) => pack.id === PetModId)?.enabled, false)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

void test('copies legacy window state into the mod data owner without deleting the rollback source', async () => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-pet-window-migration-'))
  const legacyPath = join(root, 'pet-window.json')
  const modPath = join(root, 'mod-data', PetModId, 'window-state.json')
  try {
    await writeFile(
      legacyPath,
      JSON.stringify({ enabled: true, x: 120, y: 240, locale: 'zh-CN' }),
      'utf8'
    )
    const state = new PetWindowStateStore(modPath, legacyPath).read()

    assert.deepEqual(state, {
      enabled: true,
      introduced: true,
      x: 120,
      y: 240,
      locale: 'zh-CN',
      layoutVersion: undefined,
    })
    assert.equal(JSON.parse(await readFile(modPath, 'utf8')).enabled, true)
    assert.equal(JSON.parse(await readFile(legacyPath, 'utf8')).enabled, true)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
