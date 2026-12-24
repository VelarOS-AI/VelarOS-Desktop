import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rename, rm, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'

import { selectCoreMetadata } from '@main/domain/rules/CoreUpdateMetadata'
import { openStandardNodeRuntime } from '@main/infrastructure/StandardNodeRuntime'
import { openDesktopFeaturePreferences } from '@main/infrastructure/storage/DesktopFeatureProfile'

import { coreRelease } from '../../updates/fixtures/coreRelease'

async function fixture(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), 'velaros-profile-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  const media = join(root, 'Resources')
  const data = join(root, 'data')
  const initial = join(media, 'desktop-profile.json')
  const core = join(media, 'desktop-core.json')
  const features = join(data, 'features')
  const state = join(features, 'activation.json')
  await mkdir(media)
  await mkdir(data)
  return { root, media, data, initial, core, features, state }
}

for (const profile of ['lite', 'pro'] as const) {
  void test(`${profile} full → shared core → restart retains the first install and its full fallback`, async (t) => {
    const { root, media, data, initial, core, state } = await fixture(t)
    const other = profile === 'pro' ? 'lite' : 'pro'
    await writeFile(initial, JSON.stringify({ profile }))
    assert.equal(openDesktopFeaturePreferences(data, media, other).profile, profile)
    const installed = await readFile(state)
    await rm(initial)
    await writeFile(core, '{"schemaVersion":1}')
    for (let boot = 0; boot < 2; boot++) {
      assert.equal(openDesktopFeaturePreferences(data, media, other).profile, profile)
      assert.deepEqual(await readFile(state), installed)
    }
    assert.equal(
      openDesktopFeaturePreferences(join(root, 'another-data-root'), media).hasInstallationProfile,
      false
    )
    await rm(state)
    assert.equal(openDesktopFeaturePreferences(data, media).profile, profile)
    assert.equal('profile' in JSON.parse(await readFile(state, 'utf8')), false)
    const preferences = openDesktopFeaturePreferences(data, media)
    preferences.setEnabled('memory', false)
    preferences.finishSeed('office')
    const changed = await readFile(state)
    const runtime = await openStandardNodeRuntime(media, data)
    assert.equal(runtime.ready, false)
    const release = coreRelease('darwin', preferences.profile)
    const selected = await selectCoreMetadata(
      release.original,
      release.artifacts,
      preferences.profile,
      runtime.canReuse
    )
    assert.deepEqual(selected, { bytes: release.original })
    assert.equal(
      release.fullName,
      `VelarOS-${profile === 'pro' ? 'Pro' : 'Lite'}-1.2.3-arm64-mac.zip`
    )
    await rm(core)
    await writeFile(initial, JSON.stringify({ profile: other }))
    const restored = openDesktopFeaturePreferences(data, media)
    assert.equal(restored.profile, profile)
    assert.equal(restored.enabled('memory', true), false)
    assert.equal(restored.needsSeed('office'), false)
    assert.deepEqual(await readFile(state), changed)
  })
}

void test('only development honors its profile override; legacy complete media defaults to Pro', async (t) => {
  const { root, media, data } = await fixture(t)
  assert.equal(openDesktopFeaturePreferences(data, media, 'lite').profile, 'pro')
  assert.equal(
    openDesktopFeaturePreferences(join(root, 'dev-lite'), undefined, 'lite').profile,
    'lite'
  )
  assert.equal(openDesktopFeaturePreferences(join(root, 'dev'), undefined, '').profile, 'pro')
})

void test('a fresh core keeps full update recovery open without pinning the fallback edition', async (t) => {
  const { media, data, initial, core } = await fixture(t)
  await writeFile(core, '{"schemaVersion":1}')
  const recovery = openDesktopFeaturePreferences(data, media, 'pro')
  assert.equal(recovery.profile, 'lite')
  assert.equal(recovery.hasInstallationProfile, false)
  recovery.setEnabled('people', false)
  await assert.rejects(stat(join(data, 'desktop-profile.json')), { code: 'ENOENT' })
  await rm(core)
  await writeFile(initial, '{"profile":"pro"}')
  const repaired = openDesktopFeaturePreferences(data, media)
  assert.equal(repaired.hasInstallationProfile, true)
  assert.equal(repaired.profile, 'pro')
  assert.equal(repaired.enabled('people', true), false)
})

void test('invalid or conflicting media and damaged user state remain intact', async (t) => {
  const { media, data, initial, core, state } = await fixture(t)
  await writeFile(core, '{"schemaVersion":1}')
  await assert.rejects(stat(state), { code: 'ENOENT' })
  await writeFile(initial, '{"profile":"lite"}')
  assert.throws(() => openDesktopFeaturePreferences(data, media), /both installer and core/u)
  await rm(initial)
  await writeFile(core, '{"schemaVersion":2}')
  assert.throws(() => openDesktopFeaturePreferences(data, media))
  await rm(core)
  await writeFile(initial, '{"profile":"other"}')
  assert.throws(() => openDesktopFeaturePreferences(data, media))
  await writeFile(initial, '{"profile":"lite"}')
  openDesktopFeaturePreferences(data, media)
  await writeFile(state, '{damaged')
  await rm(initial)
  await writeFile(core, '{"schemaVersion":1}')
  assert.throws(() => openDesktopFeaturePreferences(data, media))
  assert.equal(await readFile(state, 'utf8'), '{damaged')
})

void test('core refuses redirected preferences and full media cannot initialize through a linked features directory', async (t) => {
  const { root, media, data, initial, core, features, state } = await fixture(t)
  const other = join(root, 'other-features')
  await mkdir(other)
  await symlink(other, features, process.platform === 'win32' ? 'junction' : 'dir')
  await writeFile(initial, '{"profile":"pro"}')
  assert.throws(() => openDesktopFeaturePreferences(data, media), /real features directory/u)
  await assert.rejects(stat(join(other, 'activation.json')), { code: 'ENOENT' })
  await rm(features)
  const preferences = openDesktopFeaturePreferences(data, media)
  const original = join(root, 'original-features')
  await rename(features, original)
  await symlink(other, features, process.platform === 'win32' ? 'junction' : 'dir')
  assert.throws(() => preferences.setEnabled('office', true), /real features directory/u)
  await rm(features)
  await mkdir(features)
  if (process.platform === 'win32') return
  await symlink(join(original, 'activation.json'), state)
  await rm(initial)
  await writeFile(core, '{"schemaVersion":1}')
  assert.throws(
    () => openDesktopFeaturePreferences(data, media),
    /Invalid feature preferences file/u
  )
  await rm(core)
  await symlink(state, initial)
  assert.throws(() => openDesktopFeaturePreferences(data, media), /Invalid Desktop media marker/u)
})
