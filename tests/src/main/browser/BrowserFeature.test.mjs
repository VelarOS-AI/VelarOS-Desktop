import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { test } from 'node:test'

import { Database } from 'bun:sqlite'
import { c as archive } from 'tar'

import { createSkillRegistry } from '@velaros-ai/capabilities/skills'
import { createExclusiveSqliteLock } from '@velaros-ai/velaros/core/utils/ExclusiveSqliteLock'

import { officialPlugin, preparePluginSource } from '../../../../scripts/build/officialPlugins.mjs'
import { BrowserFeature } from '../../../../src/main/application/services/BrowserFeature'
import { FeatureService } from '../../../../src/main/application/services/FeatureService'
import { FeatureActivationPreferences } from '../../../../src/main/infrastructure/storage/FeatureActivationPreferences'
import { FeatureImport } from '../../../../src/main/infrastructure/storage/FeatureImport'
import { PeopleStore } from '../../../../src/main/infrastructure/storage/PeopleStore'
import { PluginStore } from '../../../../src/main/infrastructure/storage/PluginStore'

test('the installed browser generation owns host activation across replacement, restart and removal', async (t) => {
  const root = await mkdtemp(join(tmpdir(), 'velaros-browser-feature-'))
  const repo = resolve(import.meta.dirname, '../../../..')
  t.after(() => rm(root, { recursive: true, force: true }))
  const plugin = await officialPlugin(repo, 'browser')
  const source = join(root, 'source')
  await preparePluginSource(source, plugin)
  const file = 'browser.tar.gz'
  await archive({ cwd: source, file: join(root, file), gzip: true }, ['plugin.json', 'skills'])
  const bytes = await readFile(join(root, file))
  const release = {
    version: plugin.manifest.version,
    platforms: {
      [`${process.platform}-${process.arch}`]: {
        file,
        size: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      },
    },
  }
  const distribution = {
    getPluginManifest: async () => ({
      baseUrl: 'https://example.invalid',
      value: { plugins: { browser: release } },
    }),
    fetchPluginArtifact: async () => new Response(bytes),
  }
  const id = '@velaros-ai/skill-browser'
  const notifications = []
  const open = async () => {
    const registry = createSkillRegistry({
      directory: join(root, 'skills'),
      nodeVersion: process.versions.node,
      installer: {
        install: async () => assert.fail('The official browser has no install dependencies.'),
      },
      lock: createExclusiveSqliteLock(() => new Database(join(root, 'lock.db'))),
    })
    const features = new FeatureService(
      registry,
      new FeatureImport(join(root, 'staging')),
      new PluginStore(join(root, 'packages'), join(repo, 'resources/plugins')),
      distribution,
      new PeopleStore(join(root, 'people')),
      undefined,
      new FeatureActivationPreferences(join(root, 'config/preferences.json'), 'lite')
    )
    const host = new BrowserFeature(features, () => ({
      closed: false,
      async close() {
        this.closed = true
      },
    }))
    await features.collect()
    host.subscribe((service) => notifications.push(service))
    await host.start()
    return {
      features,
      host,
      install: () => features.install({ distributionId: 'browser', requestId: randomUUID() }),
      async close() {
        await host.close()
        await features.dispose()
      },
    }
  }

  let app = await open()
  try {
    assert.throws(() => app.host.require(), { code: 'UNAVAILABLE' })
    await app.install()
    const first = app.host.require()
    assert.equal(notifications.at(-1), first)
    await app.install()
    const second = app.host.require()
    assert.notEqual(second, first)
    assert.equal(first.closed, true)
    await app.features.setEnabled(id, false)
    assert.equal(second.closed, true)
    assert.equal(notifications.at(-1), null)
    await app.close()
    app = await open()
    assert.equal(app.host.current, null)
    await app.features.setEnabled(id, true)
    assert.ok(app.host.current)
    await app.close()
    app = await open()
    const restored = app.host.require()
    await app.features.remove(id)
    assert.equal(restored.closed, true)
    assert.throws(() => app.host.require(), { code: 'UNAVAILABLE' })
    await app.install()
    assert.ok(app.host.current)
  } finally {
    await app.close()
  }
})
