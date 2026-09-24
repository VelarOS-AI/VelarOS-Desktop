// 用途：验证 Release 候选规划、版本不可变规则、幂等跳过和 Cloud 导入清单合同。
import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, verify as verifyBytes } from 'node:crypto'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, test } from 'node:test'

import {
  applyAttestations,
  buildCloudImportCatalog,
  buildPluginPlans,
  buildSoftwarePlan,
  buildStagedOnlyPlans,
  canonicalJson,
  hydratePlanFromAvailableStagedPlatforms,
  hydratePlanFromStagedPlatforms,
  isTrustedGitHubAssetHost,
  loadDesktopReleaseNote,
  parseArguments,
  publishCloudImportCatalog,
  publishCompletionManifest,
  publishPlan,
  stagePlan,
  validateSourceCommit,
} from '../../../../scripts/publishing/publishReleaseCandidates.mjs'

const cleanupRoots = []

afterEach(async () => {
  await Promise.all(
    cleanupRoots.splice(0).map((root) => rm(root, { recursive: true, force: true }))
  )
})

async function temporaryRoot() {
  const root = await mkdtemp(join(tmpdir(), 'velaros-release-candidates-'))
  cleanupRoots.push(root)
  return root
}

async function writeFileWithParents(path, content) {
  await mkdir(join(path, '..'), { recursive: true })
  await writeFile(path, content)
}

async function writePluginCatalog(root) {
  const files = [
    ['codegraph-darwin-arm64-1.2.3.tar.gz', 'darwin'],
    ['codegraph-win32-x64-1.2.3.tar.gz', 'windows'],
  ]
  const platforms = {}
  for (const [file, content] of files) {
    await writeFile(join(root, file), content)
    const platformKey = file.includes('darwin') ? 'darwin-arm64' : 'win32-x64'
    platforms[platformKey] = {
      file,
      sha256: createHash('sha256').update(content).digest('hex'),
      size: Buffer.byteLength(content),
    }
  }
  await writeFile(
    join(root, 'manifest.json'),
    JSON.stringify({ plugins: { codegraph: { version: '1.2.3', platforms } } })
  )
}

class FakeGitHubClient {
  constructor() {
    this.release = null
    this.assets = []
    this.uploads = []
    this.deletes = []
    this.nextAssetId = 100
  }

  async getReleaseByTag() {
    return this.release
  }

  async createCandidateRelease() {
    this.release = { id: 7, draft: false, prerelease: true }
    return this.release
  }

  async listReleaseAssets() {
    return this.assets
  }

  async remoteAssetSha256(asset) {
    return asset.sha256
  }

  async uploadAsset(_releaseId, artifact) {
    const asset = {
      id: this.nextAssetId,
      name: artifact.fileName,
      size: artifact.sizeBytes,
      sha256: artifact.sha256,
      content: await readFile(artifact.path),
    }
    this.nextAssetId += 1
    this.assets.push(asset)
    this.uploads.push(asset.name)
    return asset
  }

  async deleteAsset(assetId) {
    const asset = this.assets.find((candidate) => candidate.id === assetId)
    if (asset) this.deletes.push(asset.name)
    this.assets = this.assets.filter((candidate) => candidate.id !== assetId)
  }

  async readJsonAsset(asset) {
    return JSON.parse(asset.content.toString('utf8'))
  }
}

describe('release candidate publisher', () => {
  test('keeps the current Desktop release note publishable', async () => {
    const packageJson = JSON.parse(await readFile('package.json', 'utf8'))
    const releaseNote = await loadDesktopReleaseNote(packageJson.version)

    assert.equal(releaseNote.version, packageJson.version)
  })

  test('classifies every software distribution asset and ignores builder diagnostics', async () => {
    const root = await temporaryRoot()
    const installers = join(root, 'installers')
    await writeFileWithParents(
      join(installers, 'velaros-installer-darwin-arm64', 'VelarOS-0.1.0.dmg'),
      'dmg'
    )
    await writeFileWithParents(
      join(installers, 'velaros-installer-darwin-arm64', 'VelarOS-0.1.0-mac.zip'),
      'zip'
    )
    await writeFileWithParents(
      join(installers, 'velaros-installer-darwin-arm64', 'latest-mac.yml'),
      'metadata'
    )
    await writeFileWithParents(
      join(installers, 'velaros-installer-darwin-arm64', 'builder-debug.yml'),
      'diagnostic'
    )
    await writeFileWithParents(
      join(installers, 'velaros-installer-darwin-arm64', 'VelarOS-0.1.0-mac.zip.blockmap'),
      'blockmap'
    )
    await writeFileWithParents(
      join(installers, 'velaros-installer-darwin-arm64', 'VelarOS-0.1.0.dmg.blockmap'),
      'dmg-blockmap'
    )

    const plan = await buildSoftwarePlan({
      installersDirectory: installers,
      version: '0.1.0',
      channel: 'stable',
    })

    assert.deepEqual(
      plan.artifacts.map(({ artifactRole, format }) => [artifactRole, format]).sort(),
      [
        ['installer', 'dmg'],
        ['update-metadata', 'blockmap'],
        ['update-metadata', 'blockmap'],
        ['update-metadata', 'yml'],
        ['update-package', 'zip'],
      ]
    )
    assert.ok(plan.artifacts.every((artifact) => artifact.fileName.includes('0.1.0')))
    assert.ok(plan.artifacts.every((artifact) => artifact.signatureStatus === 'unsigned'))

    const verifiedMetadata = Object.fromEntries(
      plan.artifacts
        .filter((artifact) => artifact.artifactRole === 'update-metadata')
        .map((artifact) => [
          artifact.fileName,
          { sha256: artifact.sha256, signatureStatus: 'verified' },
        ])
    )
    applyAttestations([plan], { schemaVersion: 1, artifacts: verifiedMetadata })
    assert.ok(
      plan.artifacts
        .filter((artifact) => artifact.artifactRole === 'update-metadata')
        .every((artifact) => artifact.signatureStatus === 'verified')
    )
  })

  test('ignores unpacked Windows executables and the temporary NSIS uninstaller', async () => {
    const root = await temporaryRoot()
    const installers = join(root, 'installers')
    await writeFileWithParents(join(installers, 'VelarOS-Desktop-Setup-0.1.0-x64.exe'), 'setup')
    await writeFileWithParents(
      join(installers, 'VelarOS-Desktop-Setup-0.1.0-x64.exe.blockmap'),
      'blockmap'
    )
    await writeFileWithParents(join(installers, 'latest.yml'), 'metadata')
    await writeFileWithParents(
      join(installers, 'win-unpacked', 'VelarOS Desktop.exe'),
      'application'
    )
    await writeFileWithParents(
      join(installers, 'win-unpacked', 'resources', 'elevate.exe'),
      'helper'
    )
    await writeFileWithParents(
      join(installers, 'VelarOS-Desktop-Setup-0.1.0-x64.__uninstaller.exe'),
      'temporary-uninstaller'
    )

    const plan = await buildSoftwarePlan({
      installersDirectory: installers,
      version: '0.1.0',
      channel: 'stable',
    })

    assert.deepEqual(
      plan.artifacts.map(({ artifactRole, format }) => [artifactRole, format]).sort(),
      [
        ['installer', 'exe'],
        ['update-metadata', 'blockmap'],
        ['update-metadata', 'yml'],
      ]
    )
    assert.ok(
      plan.artifacts.some(({ fileName }) => fileName === 'VelarOS-Desktop-Setup-0.1.0-x64.exe')
    )
  })

  test('classifies a macOS dmg blockmap from a flat upload directory', async () => {
    const root = await temporaryRoot()
    const installers = join(root, 'installers')
    await writeFileWithParents(join(installers, 'VelarOS-0.1.9-arm64.dmg'), 'dmg')
    await writeFileWithParents(join(installers, 'VelarOS-0.1.9-arm64.dmg.blockmap'), 'dmg-blockmap')

    const plan = await buildSoftwarePlan({
      installersDirectory: installers,
      version: '0.1.9',
      channel: 'canary',
    })

    const dmgBlockmap = plan.artifacts.find((artifact) =>
      artifact.fileName.endsWith('.dmg.blockmap')
    )
    assert.equal(dmgBlockmap?.platform, 'darwin')
    assert.equal(dmgBlockmap?.arch, 'arm64')
  })

  test('keeps every plugin version independent and verifies its manifest hash', async () => {
    const root = await temporaryRoot()
    await writePluginCatalog(root)

    const [plan] = await buildPluginPlans({ pluginsDirectory: root, channel: 'beta' })

    assert.equal(plan.tag, 'plugin-codegraph-v1.2.3')
    assert.equal(plan.channel, 'beta')
    assert.deepEqual(
      plan.artifacts.map(({ artifactRole, format }) => [artifactRole, format]),
      [
        ['plugin-package', 'tar.gz'],
        ['plugin-package', 'tar.gz'],
      ]
    )
  })

  test('keeps Windows and Linux update metadata in separate platform roles', async () => {
    const root = await temporaryRoot()
    await writeFileWithParents(
      join(root, 'velaros-installer-win32-x64', 'latest.yml'),
      'windows-metadata'
    )
    await writeFileWithParents(
      join(root, 'velaros-installer-linux-x64', 'latest-linux.yml'),
      'linux-metadata'
    )

    const plan = await buildSoftwarePlan({
      installersDirectory: root,
      version: '0.1.0',
      channel: 'canary',
    })

    assert.deepEqual(plan.artifacts.map(({ platform, arch }) => `${platform}-${arch}`).sort(), [
      'linux-x64',
      'win32-x64',
    ])
  })

  test('uploads manifest last, then gives an entirely skipped rerun one source commit', async () => {
    const root = await temporaryRoot()
    const installers = join(root, 'installers')
    const manifests = join(root, 'manifests')
    const dmgPath = join(installers, 'velaros-installer-darwin-arm64', 'VelarOS-2.0.0.dmg')
    await writeFileWithParents(dmgPath, 'candidate')
    const plan = await buildSoftwarePlan({
      installersDirectory: installers,
      version: '2.0.0',
      channel: 'canary',
    })
    const client = new FakeGitHubClient()

    const first = await publishPlan({
      plan,
      client,
      manifestDirectory: manifests,
      dryRun: false,
      sourceRepository: 'VelarOS-AI/VelarOS-Desktop',
      sourceCommit: 'abc1234',
    })
    assert.match(client.uploads.at(-1), /^candidate-desktop-v2\.0\.0-canary\.json$/u)
    const firstUploadCount = client.uploads.length
    const firstCatalog = buildCloudImportCatalog([first], 'abc1234')
    assert.equal(firstCatalog.artifacts[0].sourceCommit, 'abc1234')

    const second = await publishPlan({
      plan,
      client,
      manifestDirectory: manifests,
      dryRun: false,
      sourceRepository: 'VelarOS-AI/VelarOS-Desktop',
      sourceCommit: 'abc1234',
    })
    assert.equal(client.uploads.length, firstUploadCount)
    assert.ok(second.assets.every((asset) => !asset.uploaded))

    const catalog = buildCloudImportCatalog([second], 'abc1234')
    assert.deepEqual(catalog, {
      schemaVersion: 2,
      artifacts: [
        {
          kind: 'software',
          softwareProduct: 'desktop',
          version: '2.0.0',
          channel: 'canary',
          platform: 'darwin',
          arch: 'arm64',
          assetId: String(first.assets[0].assetId),
          fileName: 'VelarOS-2.0.0.dmg',
          sha256: plan.artifacts[0].sha256,
          sizeBytes: 9,
          signatureStatus: 'unsigned',
          artifactRole: 'installer',
          format: 'dmg',
          githubTag: 'desktop-v2.0.0',
          sourceCommit: 'abc1234',
        },
      ],
    })
  })

  test('merges locally staged macOS assets before publishing the complete Desktop manifest', async () => {
    const root = await temporaryRoot()
    const macInstallers = join(root, 'mac-installers')
    const remoteInstallers = join(root, 'remote-installers')
    const manifests = join(root, 'manifests')
    await writeFileWithParents(
      join(macInstallers, 'velaros-installer-darwin-arm64', 'VelarOS-2.0.1.dmg'),
      'mac-dmg'
    )
    await writeFileWithParents(
      join(macInstallers, 'velaros-installer-darwin-arm64', 'VelarOS-2.0.1-mac.zip'),
      'mac-zip'
    )
    await writeFileWithParents(
      join(remoteInstallers, 'velaros-installer-win32-x64', 'VelarOS-2.0.1.exe'),
      'windows'
    )
    await writeFileWithParents(
      join(remoteInstallers, 'velaros-installer-linux-x64', 'VelarOS-2.0.1.AppImage'),
      'linux'
    )
    const client = new FakeGitHubClient()
    const macPlan = await buildSoftwarePlan({
      installersDirectory: macInstallers,
      version: '2.0.1',
      channel: 'stable',
    })
    await stagePlan({
      plan: macPlan,
      platformKey: 'darwin-arm64',
      client,
      manifestDirectory: manifests,
      sourceRepository: 'VelarOS-AI/VelarOS-Desktop',
      sourceCommit: 'a'.repeat(40),
    })

    const remotePlan = await buildSoftwarePlan({
      installersDirectory: remoteInstallers,
      version: '2.0.1',
      channel: 'stable',
    })
    await hydratePlanFromStagedPlatforms({
      plan: remotePlan,
      platformKeys: ['darwin-arm64'],
      client,
      sourceCommit: 'a'.repeat(40),
    })
    assert.deepEqual([...new Set(remotePlan.artifacts.map(({ platform }) => platform))].sort(), [
      'darwin',
      'linux',
      'win32',
    ])

    await publishPlan({
      plan: remotePlan,
      client,
      manifestDirectory: manifests,
      dryRun: false,
      sourceRepository: 'VelarOS-AI/VelarOS-Desktop',
      sourceCommit: 'a'.repeat(40),
    })
    const manifest = JSON.parse(
      await readFile(join(manifests, 'candidate-desktop-v2.0.1-stable.json'), 'utf8')
    )
    assert.deepEqual([...new Set(manifest.artifacts.map(({ platform }) => platform))].sort(), [
      'darwin',
      'linux',
      'win32',
    ])
  })

  test('rejects a staged platform built from a different source commit', async () => {
    const root = await temporaryRoot()
    const installers = join(root, 'installers')
    const manifests = join(root, 'manifests')
    await writeFileWithParents(
      join(installers, 'velaros-installer-darwin-arm64', 'VelarOS-2.0.2.dmg'),
      'mac'
    )
    const client = new FakeGitHubClient()
    const stagedPlan = await buildSoftwarePlan({
      installersDirectory: installers,
      version: '2.0.2',
      channel: 'stable',
    })
    await stagePlan({
      plan: stagedPlan,
      platformKey: 'darwin-arm64',
      client,
      manifestDirectory: manifests,
      sourceRepository: 'VelarOS-AI/VelarOS-Desktop',
      sourceCommit: 'a'.repeat(40),
    })

    await assert.rejects(
      hydratePlanFromStagedPlatforms({
        plan: { ...stagedPlan, artifacts: [] },
        platformKeys: ['darwin-arm64'],
        client,
        sourceCommit: 'b'.repeat(40),
      }),
      /source commit/u
    )
  })

  test('finalizes whichever native platforms are staged without requiring the others', async () => {
    const root = await temporaryRoot()
    const installers = join(root, 'installers')
    const manifests = join(root, 'manifests')
    await writeFileWithParents(
      join(installers, 'velaros-installer-win32-x64', 'VelarOS-2.0.4.exe'),
      'windows-only'
    )
    const client = new FakeGitHubClient()
    const stagedPlan = await buildSoftwarePlan({
      installersDirectory: installers,
      version: '2.0.4',
      channel: 'stable',
    })
    await stagePlan({
      plan: stagedPlan,
      platformKey: 'win32-x64',
      client,
      manifestDirectory: manifests,
      sourceRepository: 'VelarOS-AI/VelarOS-Desktop',
      sourceCommit: 'a'.repeat(40),
    })

    const finalPlan = { ...stagedPlan, artifacts: [] }
    const available = await hydratePlanFromAvailableStagedPlatforms({
      plan: finalPlan,
      client,
      sourceCommit: 'a'.repeat(40),
    })
    assert.deepEqual(available, ['win32-x64'])
    assert.deepEqual([...new Set(finalPlan.artifacts.map(({ platform }) => platform))], ['win32'])
  })

  test('marks hash-verified staged plugin archives as verified', async () => {
    const root = await temporaryRoot()
    const plugins = join(root, 'plugins')
    const manifests = join(root, 'manifests')
    await mkdir(plugins, { recursive: true })
    await writePluginCatalog(plugins)
    const client = new FakeGitHubClient()
    const [stagedPlan] = await buildPluginPlans({
      pluginsDirectory: plugins,
      channel: 'stable',
    })
    const stagedMacPlan = {
      ...stagedPlan,
      artifacts: stagedPlan.artifacts.filter(({ platform }) => platform === 'darwin'),
    }
    await stagePlan({
      plan: stagedMacPlan,
      platformKey: 'darwin-arm64',
      client,
      manifestDirectory: manifests,
      sourceRepository: 'VelarOS-AI/VelarOS-Desktop',
      sourceCommit: 'a'.repeat(40),
    })
    await publishPlan({
      plan: stagedMacPlan,
      client,
      manifestDirectory: manifests,
      dryRun: false,
      sourceRepository: 'VelarOS-AI/VelarOS-Desktop',
      sourceCommit: 'a'.repeat(40),
    })

    const finalPlan = { ...stagedPlan, artifacts: [] }
    await hydratePlanFromStagedPlatforms({
      plan: finalPlan,
      platformKeys: ['darwin-arm64'],
      client,
      sourceCommit: 'a'.repeat(40),
    })

    assert.equal(finalPlan.artifacts.length, 1)
    assert.equal(finalPlan.artifacts[0].format, 'tar.gz')
    assert.equal(finalPlan.artifacts[0].signatureStatus, 'verified')

    await publishPlan({
      plan: finalPlan,
      client,
      manifestDirectory: manifests,
      dryRun: false,
      sourceRepository: 'VelarOS-AI/VelarOS-Desktop',
      sourceCommit: 'a'.repeat(40),
      refreshCandidateManifest: true,
    })
    assert.ok(client.deletes.includes('candidate-plugin-codegraph-v1.2.3-stable.json'))
    assert.equal(
      JSON.parse(
        client.assets
          .find(({ name }) => name === 'candidate-plugin-codegraph-v1.2.3-stable.json')
          .content.toString('utf8')
      ).artifacts[0].signatureStatus,
      'verified'
    )
  })

  test('refreshes stale staged Desktop completion before catalog publication', async () => {
    const root = await temporaryRoot()
    const installers = join(root, 'installers')
    const manifests = join(root, 'manifests')
    await writeFileWithParents(
      join(installers, 'velaros-installer-darwin-arm64', 'VelarOS-2.0.3.dmg'),
      'same-notarized-binary'
    )
    const plan = await buildSoftwarePlan({
      installersDirectory: installers,
      version: '2.0.3',
      channel: 'stable',
    })
    const client = new FakeGitHubClient()
    await publishPlan({
      plan,
      client,
      manifestDirectory: manifests,
      dryRun: false,
      sourceRepository: 'VelarOS-AI/VelarOS-Desktop',
      sourceCommit: 'a'.repeat(40),
    })

    const [artifact] = plan.artifacts
    applyAttestations([plan], {
      schemaVersion: 1,
      artifacts: {
        [artifact.fileName]: {
          sha256: artifact.sha256,
          signatureStatus: 'notarized',
        },
      },
    })
    const result = await publishPlan({
      plan,
      client,
      manifestDirectory: manifests,
      dryRun: false,
      sourceRepository: 'VelarOS-AI/VelarOS-Desktop',
      sourceCommit: 'a'.repeat(40),
      refreshCandidateManifest: true,
      deferCompletionManifest: true,
    })

    assert.ok(client.deletes.includes('candidate-desktop-v2.0.3-stable.json'))
    assert.equal(client.deletes.includes(artifact.fileName), false)
    assert.equal(
      client.assets.some(({ name }) => name === 'candidate-desktop-v2.0.3-stable.json'),
      false
    )

    const { privateKey } = generateKeyPairSync('ed25519')
    await publishCloudImportCatalog({
      result,
      client,
      manifestDirectory: manifests,
      sourceCommit: 'a'.repeat(40),
      signingOptions: {
        privateKeyBase64: privateKey
          .export({ format: 'der', type: 'pkcs8' })
          .toString('base64'),
        keyId: 'release-fixture',
      },
    })
    await publishCompletionManifest({ result, client })
    assert.deepEqual(client.uploads.slice(-2), [
      'catalog-desktop-v2.0.3-stable.json',
      'candidate-desktop-v2.0.3-stable.json',
    ])
  })

  test('keeps a Desktop version on the channel embedded by its installer build', async () => {
    const root = await temporaryRoot()
    const installers = join(root, 'installers')
    const manifests = join(root, 'manifests')
    await writeFileWithParents(
      join(installers, 'velaros-installer-linux-x64', 'VelarOS-2.1.0.AppImage'),
      'same-binary'
    )
    const client = new FakeGitHubClient()
    const canaryPlan = await buildSoftwarePlan({
      installersDirectory: installers,
      version: '2.1.0',
      channel: 'canary',
    })
    await publishPlan({
      plan: canaryPlan,
      client,
      manifestDirectory: manifests,
      dryRun: false,
      sourceRepository: '',
      sourceCommit: 'abc1234',
    })
    const stablePlan = await buildSoftwarePlan({
      installersDirectory: installers,
      version: '2.1.0',
      channel: 'stable',
    })
    await assert.rejects(
      publishPlan({
        plan: stablePlan,
        client,
        manifestDirectory: manifests,
        dryRun: false,
        sourceRepository: '',
        sourceCommit: 'def5678',
      }),
      /已固定为其他 Desktop 更新通道/u
    )
    await assert.rejects(
      buildSoftwarePlan({ installersDirectory: installers, version: '2.1.1', channel: 'beta' }),
      /只支持 stable \/ canary/u
    )
  })

  test('gives partially skipped plugin assets the same current source commit', async () => {
    const root = await temporaryRoot()
    const plugins = join(root, 'plugins')
    const manifests = join(root, 'manifests')
    await mkdir(plugins, { recursive: true })
    await writePluginCatalog(plugins)
    const client = new FakeGitHubClient()
    const [canaryPlan] = await buildPluginPlans({ pluginsDirectory: plugins, channel: 'canary' })
    const first = await publishPlan({
      plan: canaryPlan,
      client,
      manifestDirectory: manifests,
      dryRun: false,
      sourceRepository: '',
      sourceCommit: 'abc1234',
    })
    assert.ok(
      buildCloudImportCatalog([first], 'abc1234').artifacts.every(
        (artifact) => artifact.sourceCommit === 'abc1234'
      )
    )

    const missingAssetName = canaryPlan.artifacts[0].fileName
    client.assets = client.assets.filter((asset) => asset.name !== missingAssetName)
    const [stablePlan] = await buildPluginPlans({ pluginsDirectory: plugins, channel: 'stable' })
    const partiallyReused = await publishPlan({
      plan: stablePlan,
      client,
      manifestDirectory: manifests,
      dryRun: false,
      sourceRepository: '',
      sourceCommit: 'def5678',
    })
    assert.ok(partiallyReused.assets.some((asset) => asset.uploaded))
    assert.ok(partiallyReused.assets.some((asset) => !asset.uploaded))
    assert.ok(
      buildCloudImportCatalog([partiallyReused], 'def5678').artifacts.every(
        (artifact) => artifact.sourceCommit === 'def5678'
      )
    )
  })

  test('rejects changed bytes under an existing version', async () => {
    const root = await temporaryRoot()
    const installers = join(root, 'installers')
    const manifests = join(root, 'manifests')
    const dmgPath = join(installers, 'velaros-installer-darwin-arm64', 'VelarOS-3.0.0.dmg')
    await writeFileWithParents(dmgPath, 'first')
    const client = new FakeGitHubClient()
    const firstPlan = await buildSoftwarePlan({
      installersDirectory: installers,
      version: '3.0.0',
      channel: 'stable',
    })
    await publishPlan({
      plan: firstPlan,
      client,
      manifestDirectory: manifests,
      dryRun: false,
      sourceRepository: '',
      sourceCommit: '',
    })

    await writeFile(dmgPath, 'other')
    const changedPlan = await buildSoftwarePlan({
      installersDirectory: installers,
      version: '3.0.0',
      channel: 'stable',
    })
    await assert.rejects(
      publishPlan({
        plan: changedPlan,
        client,
        manifestDirectory: manifests,
        dryRun: false,
        sourceRepository: '',
        sourceCommit: '',
      }),
      /同版本禁止覆盖，请先提升版本号/u
    )

    const replaced = await publishPlan({
      plan: changedPlan,
      client,
      manifestDirectory: manifests,
      dryRun: false,
      sourceRepository: '',
      sourceCommit: 'b'.repeat(40),
      replaceExisting: true,
    })
    assert.ok(client.deletes.includes('VelarOS-3.0.0.dmg'))
    assert.ok(
      client.deletes.some((fileName) => /^candidate-desktop-v3\.0\.0-stable\.json$/u.test(fileName))
    )
    assert.equal(client.assets.filter((asset) => asset.name === 'VelarOS-3.0.0.dmg').length, 1)
    assert.equal(
      buildCloudImportCatalog([replaced], 'b'.repeat(40), {}, { replaceExisting: true })
        .replaceExisting,
      true
    )
  })

  test('candidate manifest stays deterministic and excludes source commit', async () => {
    const root = await temporaryRoot()
    const installers = join(root, 'installers')
    const manifests = join(root, 'manifests')
    await writeFileWithParents(
      join(installers, 'velaros-installer-linux-x64', 'VelarOS-4.0.0.AppImage'),
      'linux'
    )
    const plan = await buildSoftwarePlan({
      installersDirectory: installers,
      version: '4.0.0',
      channel: 'stable',
    })
    const client = new FakeGitHubClient()
    await publishPlan({
      plan,
      client,
      manifestDirectory: manifests,
      dryRun: false,
      sourceRepository: 'one',
      sourceCommit: 'first',
    })
    const manifest = JSON.parse(
      await readFile(join(manifests, 'candidate-desktop-v4.0.0-stable.json'), 'utf8')
    )
    assert.equal('sourceCommit' in manifest, false)
    assert.equal(manifest.state, 'candidate')
  })

  test('accepts only hash-bound, format-appropriate signing attestations', async () => {
    const root = await temporaryRoot()
    const installers = join(root, 'installers')
    await writeFileWithParents(
      join(installers, 'velaros-installer-darwin-arm64', 'VelarOS-5.0.0.dmg'),
      'signed-candidate'
    )
    const plan = await buildSoftwarePlan({
      installersDirectory: installers,
      version: '5.0.0',
      channel: 'stable',
    })
    const [artifact] = plan.artifacts

    applyAttestations([plan], {
      schemaVersion: 1,
      artifacts: {
        [artifact.fileName]: {
          sha256: artifact.sha256,
          signatureStatus: 'notarized',
        },
      },
    })
    assert.equal(artifact.signatureStatus, 'notarized')

    assert.throws(
      () =>
        applyAttestations([plan], {
          schemaVersion: 1,
          artifacts: {
            [artifact.fileName]: {
              sha256: '0'.repeat(64),
              signatureStatus: 'notarized',
            },
          },
        }),
      /sha256 与当前文件不一致/u
    )
  })

  test('rejects unsafe repository names and invalid Cloud source commits', () => {
    assert.throws(
      () => parseArguments(['--repository', 'owner/repo?token=leak']),
      /owner\/repository/u
    )
    assert.equal(validateSourceCommit('abcdef0'), 'abcdef0')
    assert.throws(() => validateSourceCommit('abc123'), /7–64 位十六进制/u)
    assert.throws(() => validateSourceCommit('not-a-git-sha'), /7–64 位十六进制/u)
    assert.deepEqual(
      parseArguments(['--require-staged-platform', 'darwin-arm64']).requiredStagedPlatforms,
      ['darwin-arm64']
    )
    assert.equal(parseArguments(['--kind', 'software', '--replace-existing']).replaceExisting, true)
    assert.throws(
      () => parseArguments(['--require-staged-platform', 'macOS-arm64']),
      /平台标识无效/u
    )
    const finalizeOptions = parseArguments([
      '--finalize-staged',
      '--kind',
      'plugins',
      '--plugin-id',
      'codegraph',
      '--require-staged-platform',
      'darwin-arm64',
    ])
    assert.equal(finalizeOptions.finalizeStaged, true)
    assert.deepEqual(finalizeOptions.pluginIds, ['codegraph'])
    assert.deepEqual(parseArguments(['--finalize-staged']).requiredStagedPlatforms, [])
    assert.throws(
      () =>
        parseArguments([
          '--stage-platform',
          'win32-x64',
          '--require-staged-platform',
          'darwin-arm64',
        ]),
      /不能同时读取/u
    )
    assert.equal(isTrustedGitHubAssetHost('release-assets.githubusercontent.com'), true)
    assert.equal(isTrustedGitHubAssetHost('github.com.evil.example'), false)
    assert.equal(isTrustedGitHubAssetHost('evilgithubusercontent.com'), false)
  })

  test('builds staged-only plugin descriptors for only requested plugin ids', async () => {
    const plans = await buildStagedOnlyPlans({
      kind: 'plugins',
      desktopVersion: '0.1.0',
      channel: 'canary',
      pluginIds: ['codegraph', 'markitdown'],
    })
    assert.deepEqual(
      plans.map(({ pluginId }) => pluginId),
      ['codegraph', 'markitdown']
    )
    assert.equal(
      plans.every(({ artifacts }) => artifacts.length === 0),
      true
    )
    await assert.rejects(
      buildStagedOnlyPlans({
        kind: 'plugins',
        desktopVersion: '0.1.0',
        channel: 'canary',
        pluginIds: ['missing-plugin'],
      }),
      /未知资源插件/u
    )
  })

  test('requires one bilingual Desktop release note for the release version', async () => {
    const root = await temporaryRoot()
    const notesPath = join(root, 'desktop.json')
    await writeFile(
      notesPath,
      JSON.stringify({
        schemaVersion: 1,
        releases: [
          {
            version: '8.0.0',
            releasedAt: '2026-07-19',
            title: { zh: '版本说明', en: 'Release notes' },
            added: { zh: ['新增链路'], en: ['Added the release pipeline'] },
            fixed: { zh: [], en: [] },
          },
        ],
      })
    )

    assert.equal((await loadDesktopReleaseNote('8.0.0', notesPath)).title.en, 'Release notes')
    await assert.rejects(loadDesktopReleaseNote('8.0.1', notesPath), /必须且只能有一份更新说明/u)
  })

  test('signs canonical catalog with Ed25519 and detects tampering', () => {
    const { privateKey, publicKey } = generateKeyPairSync('ed25519')
    const artifact = {
      kind: 'software',
      version: '6.0.0',
      platform: 'darwin',
      arch: 'arm64',
      fileName: 'VelarOS-6.0.0.dmg',
      sha256: 'a'.repeat(64),
      sizeBytes: 10,
      signatureStatus: 'notarized',
      artifactRole: 'installer',
      format: 'dmg',
    }
    const releaseNote = {
      version: '6.0.0',
      releasedAt: '2026-07-19',
      title: { zh: '已签名更新说明', en: 'Signed release notes' },
      added: { zh: ['新增说明签名'], en: ['Signed release-note content'] },
      fixed: { zh: [], en: [] },
    }
    const result = {
      plan: { channel: 'stable', tag: 'desktop-v6.0.0', releaseNote },
      assets: [{ artifact, assetId: '600', uploaded: true }],
    }
    const catalog = buildCloudImportCatalog([result], 'abcdef0', {
      privateKeyBase64: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
      keyId: 'release-2026-01',
    })

    assert.equal(catalog.attestation.algorithm, 'ed25519')
    assert.equal(catalog.attestation.keyId, 'release-2026-01')
    const signedPayload = {
      schemaVersion: catalog.schemaVersion,
      releaseNotes: catalog.releaseNotes,
      artifacts: catalog.artifacts,
    }
    assert.equal(
      verifyBytes(
        null,
        Buffer.from(canonicalJson(signedPayload)),
        publicKey,
        Buffer.from(catalog.attestation.signature, 'base64url')
      ),
      true
    )

    const tampered = structuredClone(signedPayload)
    tampered.releaseNotes[0].title.en = 'Tampered release notes'
    assert.equal(
      verifyBytes(
        null,
        Buffer.from(canonicalJson(tampered)),
        publicKey,
        Buffer.from(catalog.attestation.signature, 'base64url')
      ),
      false
    )
  })

  test('uploads one signed Cloud catalog beside the completion marker', async () => {
    const root = await temporaryRoot()
    const client = new FakeGitHubClient()
    client.release = { id: 7, draft: false, prerelease: true }
    const { privateKey } = generateKeyPairSync('ed25519')
    const plan = {
      kind: 'software',
      version: '6.1.0',
      channel: 'stable',
      tag: 'desktop-v6.1.0',
      releaseNote: {
        version: '6.1.0',
        releasedAt: '2026-09-03',
        title: { zh: '命令发布', en: 'Command publishing' },
        added: { zh: ['新增可信目录'], en: ['Added trusted catalog'] },
        fixed: { zh: [], en: [] },
      },
    }
    const artifact = {
      kind: 'software',
      version: plan.version,
      platform: 'darwin',
      arch: 'arm64',
      fileName: 'VelarOS-6.1.0.dmg',
      sha256: 'a'.repeat(64),
      sizeBytes: 10,
      signatureStatus: 'notarized',
      artifactRole: 'installer',
      format: 'dmg',
    }
    const catalog = await publishCloudImportCatalog({
      result: {
        plan,
        releaseId: '7',
        assets: [{ artifact, assetId: '610', uploaded: true }],
      },
      client,
      manifestDirectory: root,
      sourceCommit: 'abcdef0',
      signingOptions: {
        privateKeyBase64: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
        keyId: 'release-2026-01',
      },
    })

    assert.deepEqual(client.uploads, ['catalog-desktop-v6.1.0-stable.json'])
    assert.equal(catalog.attestation.keyId, 'release-2026-01')
    assert.equal(catalog.artifacts[0].assetId, '610')
  })

  test('publishes the signed catalog before the completion receipt and resumes after failure', async () => {
    const root = await temporaryRoot()
    const installers = join(root, 'installers')
    const manifests = join(root, 'manifests')
    await writeFileWithParents(
      join(installers, 'velaros-installer-darwin-arm64', 'VelarOS-6.2.0.dmg'),
      'notarized-candidate'
    )
    const plan = await buildSoftwarePlan({
      installersDirectory: installers,
      version: '6.2.0',
      channel: 'stable',
    })
    const [artifact] = plan.artifacts
    applyAttestations([plan], {
      schemaVersion: 1,
      artifacts: {
        [artifact.fileName]: {
          sha256: artifact.sha256,
          signatureStatus: 'notarized',
        },
      },
    })
    const client = new FakeGitHubClient()
    const result = await publishPlan({
      plan,
      client,
      manifestDirectory: manifests,
      dryRun: false,
      sourceRepository: 'VelarOS-AI/VelarOS-Desktop',
      sourceCommit: 'a'.repeat(40),
      deferCompletionManifest: true,
    })
    assert.equal(
      client.uploads.includes('candidate-desktop-v6.2.0-stable.json'),
      false
    )

    const { privateKey } = generateKeyPairSync('ed25519')
    const upload = client.uploadAsset.bind(client)
    client.uploadAsset = async (releaseId, candidate) => {
      if (candidate.fileName.startsWith('catalog-')) throw new Error('catalog upload failed')
      return upload(releaseId, candidate)
    }
    await assert.rejects(
      publishCloudImportCatalog({
        result,
        client,
        manifestDirectory: manifests,
        sourceCommit: 'a'.repeat(40),
        signingOptions: {
          privateKeyBase64: privateKey
            .export({ format: 'der', type: 'pkcs8' })
            .toString('base64'),
          keyId: 'release-fixture',
        },
      }),
      /catalog upload failed/u
    )
    assert.equal(
      client.uploads.includes('candidate-desktop-v6.2.0-stable.json'),
      false
    )

    client.uploadAsset = upload
    await publishCloudImportCatalog({
      result,
      client,
      manifestDirectory: manifests,
      sourceCommit: 'a'.repeat(40),
      signingOptions: {
        privateKeyBase64: privateKey
          .export({ format: 'der', type: 'pkcs8' })
          .toString('base64'),
        keyId: 'release-fixture',
      },
    })
    await publishCompletionManifest({ result, client })
    assert.deepEqual(client.uploads.slice(-2), [
      'catalog-desktop-v6.2.0-stable.json',
      'candidate-desktop-v6.2.0-stable.json',
    ])
  })

  test('rejects trusted artifact statuses without a catalog signing key', () => {
    const trustedResult = {
      plan: { channel: 'stable', tag: 'desktop-v7.0.0' },
      assets: [
        {
          artifact: {
            kind: 'software',
            version: '7.0.0',
            platform: 'win32',
            arch: 'x64',
            fileName: 'VelarOS-7.0.0.exe',
            sha256: 'b'.repeat(64),
            sizeBytes: 11,
            signatureStatus: 'signed',
            artifactRole: 'installer',
            format: 'exe',
          },
          assetId: '700',
          uploaded: true,
        },
      ],
    }
    assert.throws(
      () => buildCloudImportCatalog([trustedResult], 'abcdef0'),
      /必须配置 Release catalog Ed25519 key/u
    )

    trustedResult.assets[0].artifact.signatureStatus = 'unsigned'
    const unsignedCatalog = buildCloudImportCatalog([trustedResult], 'abcdef0')
    assert.equal('attestation' in unsignedCatalog, false)
  })
})
