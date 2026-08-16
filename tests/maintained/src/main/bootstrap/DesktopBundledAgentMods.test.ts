import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import { GameModId } from '@velaros-ai/game/contracts'

import {
  DesktopConfigurableBundledModIds,
  listPublishedDesktopOptionalModIds,
} from '../../../../../apps/desktop/src/shared/mods/DesktopModReleaseProfile'
import { createDesktopBundledAgentModSelection } from '../../../../../apps/desktop/src/main/bootstrap/DesktopBundledAgentMods'
import { DesktopAgentModPackStore } from '../../../../../apps/desktop/src/main/storage/kernel/AgentModPackStore'

void describe('Desktop bundled Agent Mod selection', () => {
  void test('production consumes exactly the committed published optional Mod set', () => {
    const selection = createDesktopBundledAgentModSelection({
      includeUnpublishedOptionalMods: false,
    })
    const publishedIds = listPublishedDesktopOptionalModIds()
    const excludedIds = DesktopConfigurableBundledModIds.filter((id) => !publishedIds.includes(id))

    assert.deepEqual([...selection.optionalBundledModIds], publishedIds)
    assert.deepEqual([...selection.unpublishedBundledModIds], excludedIds)
    assert.ok(publishedIds.every((id) => selection.bundledPacks.some((pack) => pack.id === id)))
    assert.ok(excludedIds.every((id) => selection.bundledPacks.every((pack) => pack.id !== id)))
  })

  void test('development keeps every configurable optional Mod available', () => {
    const selection = createDesktopBundledAgentModSelection({
      includeUnpublishedOptionalMods: true,
    })

    assert.deepEqual([...selection.optionalBundledModIds], [...DesktopConfigurableBundledModIds])
    assert.deepEqual([...selection.unpublishedBundledModIds], [])
  })

  void test('an unpublished official identity cannot be enabled through the Mod command path', async () => {
    const store = new DesktopAgentModPackStore(
      undefined,
      undefined,
      [],
      new Set(),
      new Set([GameModId])
    )

    await store.migrateLegacyBundledActivation('game-release-exclusion-v1', GameModId, true)
    await assert.rejects(() => store.setEnabled(GameModId, true), /当前 Desktop 发行版未发布/u)
  })

  void test('a disk pack cannot restore an unpublished official identity', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-unpublished-mod-'))
    const packDirectory = join(root, 'game-pack')
    await mkdir(packDirectory, { recursive: true })
    await writeFile(
      join(packDirectory, 'velaros.mod.json'),
      JSON.stringify({
        module: { id: GameModId, version: '0.1.0', apiVersion: 1 },
        agent: {
          id: GameModId,
          version: '0.1.0',
          manifestSchemaVersion: 1,
          engines: { velaros: '*' },
          trust: 'local-dev',
        },
      })
    )

    try {
      const store = new DesktopAgentModPackStore(
        join(root, 'mods'),
        join(root, 'registry.json'),
        [],
        new Set(),
        new Set([GameModId])
      )

      await assert.rejects(
        () => store.installFromDirectory(packDirectory),
        /当前 Desktop 发行版未发布/u
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
