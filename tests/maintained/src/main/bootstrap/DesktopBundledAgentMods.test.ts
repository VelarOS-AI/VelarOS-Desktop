import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, test } from 'node:test'

import {
  createDesktopBundledAgentModSelection,
  DesktopBundledModCatalog,
  DesktopConfigurableBundledModIds,
  DesktopFirstUseEnabledModIds,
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
          userVisibility === 'mods-page' && (releasePolicy === 'required' || publishedIdSet.has(id))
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
    assert.deepEqual([...selection.optionalBundledModIds], selection.bundledModIds)
    assert.deepEqual(
      selection.bundledModIds,
      selection.bundledPacks.map(({ id }) => id)
    )
  })

  void test('first use enables only the minimal everyday product surface', () => {
    const selection = createDesktopBundledAgentModSelection({
      includeUnpublishedOptionalMods: true,
    })

    assert.deepEqual(
      selection.bundledPacks.filter(({ defaultEnabled }) => defaultEnabled).map(({ id }) => id),
      [...DesktopFirstUseEnabledModIds]
    )
    assert.equal(
      selection.bundledPacks.find(({ id }) => id === 'velaros.image-generation')?.defaultEnabled,
      false
    )
    assert.equal(
      selection.bundledPacks.find(({ id }) => id === 'velaros.video-generation')?.defaultEnabled,
      false
    )
  })

  void test('every delivered official Mod can be toggled through the shared Mod command path', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-optional-bundled-mod-'))
    const selection = createDesktopBundledAgentModSelection({
      includeUnpublishedOptionalMods: true,
    })

    try {
      const store = new DesktopAgentModPackStore(
        join(root, 'mods'),
        join(root, 'registry.json'),
        selection.bundledPacks,
        selection.optionalBundledModIds,
        selection.unpublishedBundledModIds
      )

      for (const pack of selection.bundledPacks) {
        assert.equal(selection.optionalBundledModIds.has(pack.id), true)
        assert.equal(
          (await store.list()).find((candidate) => candidate.id === pack.id)?.enabled,
          pack.defaultEnabled
        )
        await store.setEnabled(pack.id, !pack.defaultEnabled)
        assert.equal(
          (await store.list()).find((candidate) => candidate.id === pack.id)?.enabled,
          !pack.defaultEnabled
        )
      }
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
