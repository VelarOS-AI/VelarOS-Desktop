import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import {
  createDesktopBundledAgentModSelection,
  DesktopBundledModCatalog,
  DesktopConfigurableBundledModIds,
  listPublishedDesktopOptionalModIds,
} from '../../../../../src/mods/catalog'
import { DesktopAgentModPackStore } from '../../../../../src/main/storage/kernel/AgentModPackStore'

void describe('Desktop bundled Agent Mod selection', () => {
  const unpublishedModId = 'velaros.unpublished-test'
  void test('production consumes exactly the committed published optional Mod set', () => {
    const selection = createDesktopBundledAgentModSelection({
      includeUnpublishedOptionalMods: false,
    })
    const publishedIds = listPublishedDesktopOptionalModIds()
    const publishedIdSet = new Set<string>(publishedIds)
    const excludedIds = DesktopConfigurableBundledModIds.filter((id) => !publishedIds.includes(id))

    assert.deepEqual(
      [...selection.optionalBundledModIds],
      DesktopBundledModCatalog.filter(
        ({ id, releasePolicy, userVisibility }) =>
          userVisibility === 'mods-page' &&
          (releasePolicy === 'required' || publishedIdSet.has(id))
      ).map(({ id }) => id)
    )
    assert.deepEqual([...selection.unpublishedBundledModIds], excludedIds)
    assert.deepEqual(
      selection.bundledModIds,
      selection.bundledPacks.map(({ id }) => id)
    )
    assert.ok(publishedIds.every((id) => selection.bundledPacks.some((pack) => pack.id === id)))
    assert.ok(excludedIds.every((id) => selection.bundledPacks.every((pack) => pack.id !== id)))
  })

  void test('development keeps every configurable optional Mod available', () => {
    const selection = createDesktopBundledAgentModSelection({
      includeUnpublishedOptionalMods: true,
    })

    assert.deepEqual(
      [...selection.optionalBundledModIds],
      DesktopBundledModCatalog.filter(({ userVisibility }) => userVisibility === 'mods-page').map(
        ({ id }) => id
      )
    )
    assert.deepEqual([...selection.unpublishedBundledModIds], [])
    assert.deepEqual(
      selection.bundledModIds,
      selection.bundledPacks.map(({ id }) => id)
    )
  })

  void test('a user-visible bundled Mod can be toggled through the shared Mod command path', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-optional-bundled-mod-'))
    const selection = createDesktopBundledAgentModSelection({
      includeUnpublishedOptionalMods: true,
    })
    const optionalModId = [...selection.optionalBundledModIds][0]
    assert.ok(optionalModId)
    const optionalPack = selection.bundledPacks.find((pack) => pack.id === optionalModId)
    assert.ok(optionalPack)

    try {
      const store = new DesktopAgentModPackStore(
        join(root, 'mods'),
        join(root, 'registry.json'),
        selection.bundledPacks,
        selection.optionalBundledModIds,
        selection.unpublishedBundledModIds
      )

      assert.equal(
        (await store.list()).find((pack) => pack.id === optionalModId)?.enabled,
        optionalPack.defaultEnabled
      )
      await store.setEnabled(optionalModId, !optionalPack.defaultEnabled)
      assert.equal(
        (await store.list()).find((pack) => pack.id === optionalModId)?.enabled,
        !optionalPack.defaultEnabled
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })

  void test('an unpublished official identity cannot be enabled through the Mod command path', async () => {
    const store = new DesktopAgentModPackStore(
      undefined,
      undefined,
      [],
      new Set(),
      new Set([unpublishedModId])
    )

    await store.migrateLegacyBundledActivation(
      'unpublished-release-exclusion-v1',
      unpublishedModId,
      true
    )
    await assert.rejects(
      () => store.setEnabled(unpublishedModId, true),
      /由当前 Desktop 的内置 Mod 保留/u
    )
  })

  void test('a disk pack cannot restore an unpublished official identity', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-unpublished-mod-'))
    const packDirectory = join(root, 'unpublished-pack')
    await mkdir(packDirectory, { recursive: true })
    await writeFile(
      join(packDirectory, 'velaros.mod.json'),
      JSON.stringify({
        module: { id: unpublishedModId, version: '0.1.0', apiVersion: 1 },
        agent: {
          id: unpublishedModId,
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
        new Set([unpublishedModId])
      )

      await assert.rejects(
        () => store.installFromDirectory(packDirectory),
        /由当前 Desktop 的内置 Mod 保留/u
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
