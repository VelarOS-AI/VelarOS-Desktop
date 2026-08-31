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
  const marketModId = 'velaros.market-test'
  void test('production consumes exactly the committed published optional Mod set', () => {
    const selection = createDesktopBundledAgentModSelection({
      includeDevelopmentMarketMods: false,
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
    assert.deepEqual([...selection.marketModIds], excludedIds)
    assert.deepEqual(
      selection.bundledModIds,
      selection.bundledPacks.map(({ id }) => id)
    )
    assert.ok(publishedIds.every((id) => selection.bundledPacks.some((pack) => pack.id === id)))
    assert.ok(excludedIds.every((id) => selection.bundledPacks.every((pack) => pack.id !== id)))
  })

  void test('development keeps every configurable optional Mod available', () => {
    const selection = createDesktopBundledAgentModSelection({
      includeDevelopmentMarketMods: true,
    })

    assert.deepEqual(
      [...selection.optionalBundledModIds],
      DesktopBundledModCatalog.filter(({ userVisibility }) => userVisibility === 'mods-page').map(
        ({ id }) => id
      )
    )
    assert.deepEqual([...selection.marketModIds], [])
    assert.ok(
      [...selection.optionalBundledModIds].every((id) => selection.bundledModIds.includes(id))
    )
    assert.ok(selection.bundledModIds.some((id) => !selection.optionalBundledModIds.has(id)))
    assert.deepEqual(
      selection.bundledModIds,
      selection.bundledPacks.map(({ id }) => id)
    )
  })

  void test('first use enables only the minimal everyday product surface', () => {
    const selection = createDesktopBundledAgentModSelection({
      includeDevelopmentMarketMods: true,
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
      includeDevelopmentMarketMods: true,
    })

    try {
      const store = new DesktopAgentModPackStore(
        join(root, 'mods'),
        join(root, 'registry.json'),
        selection.bundledPacks,
        selection.optionalBundledModIds,
        selection.marketModIds
      )

      for (const pack of selection.bundledPacks) {
        assert.equal(
          (await store.list()).find((candidate) => candidate.id === pack.id)?.enabled,
          pack.defaultEnabled
        )
        if (!selection.optionalBundledModIds.has(pack.id)) {
          await assert.rejects(
            () => store.setEnabled(pack.id, !pack.defaultEnabled),
            /不支持由用户启停/u
          )
          continue
        }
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

  void test('an official market identity accepts only marketplace-signed packs', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-market-mod-'))
    const packDirectory = join(root, 'market-pack')
    await mkdir(packDirectory, { recursive: true })
    await writeFile(
      join(packDirectory, 'velaros.mod.json'),
      JSON.stringify({
        module: { id: marketModId, version: '0.1.0', apiVersion: 1 },
        agent: {
          id: marketModId,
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
        new Set([marketModId])
      )

      await assert.rejects(
        () => store.installFromDirectory(packDirectory),
        /只能从经过签名校验的 Mod 市场安装/u
      )
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})
