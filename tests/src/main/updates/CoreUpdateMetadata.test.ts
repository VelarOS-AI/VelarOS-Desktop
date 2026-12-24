import assert from 'node:assert/strict'
import { test } from 'node:test'
import { dump, load } from 'js-yaml'

import { selectCoreMetadata } from '../../../../src/main/domain/rules/CoreUpdateMetadata'
import {
  recoveryAssetUrl,
  releaseForProfile,
  validateReleaseCatalog,
} from '../../../../src/main/domain/rules/UpdatesRules'
import type { CurrentSoftwareReleaseArtifact } from '../../../../src/main/domain/types/UpdatesTypes'
import { coreRelease, seedId, version } from './fixtures/coreRelease'

for (const platform of ['darwin', 'win32', 'linux'] as const) {
  void test(`${platform} profiles reference one physical core and retain separate native metadata`, async () => {
    const lite = coreRelease(platform, 'lite')
    const pro = coreRelease(platform, 'pro')
    assert.equal(lite.coreName, pro.coreName)
    assert.deepEqual(lite.bodies.get(lite.coreName), pro.bodies.get(pro.coreName))
    assert.notEqual(lite.metaName, pro.metaName)
    assert.notEqual(lite.fullName, pro.fullName)
    for (const feed of [lite, pro]) {
      const { profile } = feed.info.velarosCore
      const releases = releaseForProfile(feed.releases, profile)
      validateReleaseCatalog(releases, { platform, arch: feed.arch, channel: 'stable' })
      const fallback = await selectCoreMetadata(
        feed.original,
        releases.catalog.artifacts,
        profile,
        async () => false
      )
      assert.strictEqual(fallback.bytes, feed.original)
      const selected = await selectCoreMetadata(
        feed.original,
        releases.catalog.artifacts,
        profile,
        async (id) => id === seedId
      )
      assert.equal(selected.fileName, lite.coreName)
      const { url, sha512, size } = feed.info.velarosCore
      assert.deepEqual(load(selected.bytes.toString()), {
        ...feed.info,
        files: [{ url, sha512, size }],
        path: url,
        sha512,
        size,
      })
      for (const artifact of feed.artifacts) {
        assert.equal(
          recoveryAssetUrl(artifact),
          `https://github.com/VelarOS-AI/VelarOS-Releases/releases/download/desktop-v${version}/${artifact.fileName}`
        )
      }
    }
  })
}

void test('a core with the wrong name, role, release identity or receipt leaves the complete YAML intact', async () => {
  const { original, info, artifacts, coreName } = coreRelease('win32', 'lite')
  const core = artifacts.find((file) => file.fileName === coreName)!
  const unchanged = artifacts.filter((file) => file !== core)
  const unexpectedSeedProbe = async () => assert.fail('unadmitted core reached the seed check')
  for (const override of [
    { fileName: `VelarOS-Core-Lite-${version}-win-x64.zip` },
    { fileName: `VelarOS-Core-${version}-arm64-mac.zip` },
    { format: 'exe' },
    { artifactRole: 'installer' },
    { version: '1.2.2' },
    { channel: 'canary' },
    { arch: 'arm64' },
    { platform: 'darwin' },
    { softwareProduct: 'desktop' },
    { sizeBytes: core.sizeBytes + 1 },
    { attestationVerified: false },
    { isCurrent: false },
  ] satisfies Partial<CurrentSoftwareReleaseArtifact>[]) {
    const changed = { ...core, ...override }
    const bytes = Buffer.from(
      dump({ ...info, velarosCore: { ...info.velarosCore, url: changed.fileName } })
    )
    const choice = await selectCoreMetadata(
      bytes,
      [...unchanged, changed],
      'lite',
      unexpectedSeedProbe
    )
    assert.strictEqual(choice.bytes, bytes)
    assert.equal(choice.fileName, undefined)
  }
  const foreignCore = Buffer.from(
    dump({ ...info, velarosCore: { ...info.velarosCore, profile: 'pro' } })
  )
  assert.strictEqual(
    (await selectCoreMetadata(foreignCore, artifacts, 'lite', unexpectedSeedProbe)).bytes,
    foreignCore
  )
  assert.strictEqual(
    (await selectCoreMetadata(original, unchanged, 'lite', unexpectedSeedProbe)).bytes,
    original
  )
})

void test('the default native files and path must belong to the same complete release even without a usable core', async () => {
  const { artifacts, fullName, info } = coreRelease('win32', 'lite')
  const pro = coreRelease('win32', 'pro')
  const neverReuse = async () => false
  for (const foreign of [
    { ...info, files: [info.files[0]] },
    { ...info, path: info.velarosCore.url },
    { ...info, files: [info.velarosCore, ...info.files] },
    { ...info, sha512: 'different' },
    { ...pro.info, velarosCore: undefined },
  ]) {
    await assert.rejects(
      selectCoreMetadata(
        Buffer.from(dump(foreign)),
        [...artifacts, ...pro.artifacts],
        'lite',
        neverReuse
      ),
      /complete release|complete update/u
    )
  }
  await assert.rejects(
    selectCoreMetadata(
      Buffer.from(dump(info)),
      artifacts.filter((file) => file.fileName !== fullName),
      'lite',
      neverReuse
    ),
    /complete release/u
  )
})

void test('the catalog rejects mixed product rows, missing complete payloads and unverified stable files', () => {
  const { artifacts, releases, coreName } = coreRelease('linux', 'lite')
  const target = { platform: 'linux', arch: 'x64', channel: 'stable' } as const
  const core = artifacts.find((file) => file.fileName === coreName)!
  const validate = (rows: CurrentSoftwareReleaseArtifact[]) =>
    validateReleaseCatalog(
      { ...releases, catalog: { ...releases.catalog, artifacts: rows } },
      target
    )
  assert.throws(
    () => validate(artifacts.filter((file) => file.artifactRole !== 'installer')),
    /缺少/u
  )
  assert.throws(
    () =>
      validate(
        artifacts.map((file) => (file === core ? { ...file, softwareProduct: 'desktop' } : file))
      ),
    /完整性校验/u
  )
  assert.throws(
    () =>
      validate(
        artifacts.map((file) => ({ ...file, fileName: file.fileName.replace('-Lite-', '-Pro-') }))
      ),
    /完整性校验/u
  )
  assert.throws(
    () => validate(artifacts.map((file) => ({ ...file, attestationVerified: false }))),
    /完整性校验/u
  )
  assert.deepEqual(releaseForProfile(releases, 'pro').catalog.artifacts, [])
  assert.equal(recoveryAssetUrl({ ...core, channel: 'canary' }), null)
  assert.equal(recoveryAssetUrl({ ...core, attestationVerified: false }), null)
  assert.equal(recoveryAssetUrl({ ...core, isCurrent: false }), null)
})
