// 用途：通过真实 CLI 编排回归双规格的 stage、共享更新、增量签名与失败重试。
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { test } from 'node:test'
import yaml from 'js-yaml'
import {
  coreArtifactName,
  nativeArtifacts,
  releaseMetadataName,
} from '../../../scripts/build/desktopProfile.mjs'
import {
  desktopEditions,
  nativePlatformKeys,
} from '../../../scripts/publishing/desktopReleaseLayout.mjs'
import { GitHubReleaseProbe } from '../../../scripts/publishing/planReleaseBuilds.mjs'
import { stageMacReleaseCandidates } from '../../../scripts/publishing/stageMacReleaseCandidates.mjs'
import { desktopReleaseFixture } from './fixtures/desktopRelease.mjs'

async function fixture(t, channel) {
  const root = await mkdtemp(join(tmpdir(), 'velaros-dual-desktop-'))
  t.after(() => rm(root, { recursive: true, force: true }))
  return desktopReleaseFixture(root, channel)
}

function releaseProbe(f) {
  const probe = new GitHubReleaseProbe({
    trustedCatalogKeys: new Map([['local-fixture', f.publicKey]]),
  })
  probe.releaseByTag = (...args) => f.client.getReleaseByTag(...args)
  probe.releaseAssets = (...args) => f.client.listReleaseAssets(...args)
  probe.readJsonAsset = (...args) => f.client.readJsonAsset(...args)
  probe.remoteAssetSha256 = (...args) => f.client.remoteAssetSha256(...args)
  return probe
}

test('Windows first, then all platforms produce one signed catalog and retain the same core asset IDs on retry', async (t) => {
  const f = await fixture(t)
  const win = 'win32-x64'
  const required = ['--check-staged-platform', win]
  const tag = `desktop-v${f.version}`
  const completionName = `candidate-${tag}-${f.channel}.json`
  const probe = releaseProbe(f)
  const complete = (sourceCommit = f.sourceCommit) =>
    probe.hasCompleteCandidate(tag, /^candidate-/u, {
      requireAllNativePlatforms: true,
      paired: true,
      sourceCommit,
    })
  assert.deepEqual(await f.invoke(...required), { ready: false })
  await f.stage(win)
  assert.deepEqual(await f.invoke(...required), { ready: true })
  await assert.rejects(f.finalize(...nativePlatformKeys), /缺少必需平台/u)
  assert.equal(
    f.client.assets.some((a) => a.name === completionName),
    false
  )
  const first = (await f.finalize(win)).catalog
  assert.equal(first.artifacts.length, 10)
  assert.equal(await complete(), false)
  const ids = first.artifacts.map((row) => row.assetId)
  const uploads = f.client.uploads.length
  await f.stage(win)
  assert.deepEqual((await f.finalize(win)).catalog, first)
  assert.equal(f.client.uploads.length, uploads)
  assert.deepEqual(f.client.deletes, [])

  for (const key of nativePlatformKeys.filter((key) => key !== win)) await f.stage(key)
  const { catalog } = await f.finalize(...nativePlatformKeys)
  assert.equal(catalog.artifacts.length, 28)
  assert.equal(new Set(catalog.artifacts.map((row) => row.assetId)).size, 25)
  assert.deepEqual(
    catalog.artifacts.filter((row) => row.platform === 'win32').map((row) => row.assetId),
    ids
  )
  assert.deepEqual(
    catalog.releaseNotes.map((note) => [note.softwareProduct, note.version]),
    desktopEditions.map(({ softwareProduct }) => [softwareProduct, f.version])
  )
  assert.equal(f.client.uploads.at(-1), completionName)
  assert.equal(f.client.uploads.at(-2), `catalog-${tag}-${f.channel}.json`)
  assert.deepEqual(JSON.parse(await readFile(f.catalogPath, 'utf8')), catalog)
  for (const key of nativePlatformKeys) {
    const [platform, arch] = key.split('-')
    const name = coreArtifactName(platform, arch, f.version)
    const shared = catalog.artifacts.filter((row) => row.fileName === name)
    assert.deepEqual(
      shared.map((row) => row.softwareProduct),
      ['desktop', 'desktop-lite']
    )
    assert.deepEqual(shared[0], { ...shared[1], softwareProduct: 'desktop' })
    assert.equal(shared[0].artifactRole, 'update-package')
    assert.equal(shared[0].format, platform === 'linux' ? 'appimage' : 'zip')
    assert.equal(f.client.uploads.filter((upload) => upload === name).length, 1)
    for (const { profile, softwareProduct } of desktopEditions) {
      const [installer] = catalog.artifacts.filter(
        (row) =>
          row.platform === platform &&
          row.softwareProduct === softwareProduct &&
          row.artifactRole === 'installer'
      )
      assert.equal(
        installer.fileName,
        nativeArtifacts(platform, arch, f.version, profile).installer
      )
    }
  }
  assert.equal(await complete(), true)
  await assert.rejects(complete('b'.repeat(40)), /source commit/u)
  const uploadsBefore = [...f.client.uploads]
  assert.deepEqual((await f.finalize(win)).catalog, catalog)
  assert.deepEqual(f.client.uploads, uploadsBefore)
})

test('an interrupted upload resumes from retained bytes and a failed catalog upload leaves no completion receipt', async (t) => {
  const f = await fixture(t, 'canary')
  const upload = f.client.uploadAsset.bind(f.client)
  function interrupt(match) {
    f.client.uploadAsset = async (id, artifact) => {
      if (match(artifact.fileName)) {
        f.client.uploadAsset = upload
        throw new Error('simulated upload interruption')
      }
      return upload(id, artifact)
    }
  }
  interrupt((name) => name.startsWith('VelarOS-Lite-'))
  await assert.rejects(f.stage('linux-x64'), /simulated upload/u)
  const before = new Map(f.client.assets.map((a) => [a.name, a.id]))
  assert.ok(before.size > 0)
  assert.ok(![...before.keys()].some((name) => name.startsWith('staged-')))
  await f.stage('linux-x64')
  for (const [name, id] of before) assert.equal(f.client.assets.find((a) => a.name === name).id, id)
  interrupt((name) => name.startsWith('catalog-'))
  await assert.rejects(f.finalize('linux-x64'), /simulated upload/u)
  assert.equal(
    f.client.assets.some((a) => a.name.startsWith('candidate-')),
    false
  )
  await f.finalize('linux-x64')
  assert.match(f.client.uploads.at(-1), /-canary\.json$/u)
  const catalogAsset = f.client.assets.find((a) => a.name.startsWith('catalog-'))
  await f.client.deleteAsset(catalogAsset.id)
  interrupt((name) => name.startsWith('catalog-'))
  await assert.rejects(f.finalize('linux-x64'), /simulated upload/u)
  assert.equal(
    f.client.assets.some((a) => a.name.startsWith('candidate-')),
    false
  )
  await f.finalize('linux-x64')
  assert.match(f.client.uploads.at(-1), /^candidate-/u)
})

test('staging rejects missing Lite media, a different seed, a wrong fallback and stale core bytes before creating the tag', async (t) => {
  const f = await fixture(t)
  const { directory } = f.native.get('win32-x64')
  const { installer, metadata } = nativeArtifacts('win32', 'x64', f.version, 'lite')
  const candidate = join(directory, installer)
  const old = join(directory, installer.replace(f.version, '0.0.1'))
  await rename(candidate, old)
  await assert.rejects(f.stage('win32-x64'), /缺少发布文件/u)
  await rename(old, candidate)
  const yml = join(directory, releaseMetadataName(metadata, f.version, 'lite', 'core'))
  const original = await readFile(yml, 'utf8')
  for (const [change, expected] of [
    [
      (info) => {
        info.version = '0.0.1'
      },
      /完整更新/u,
    ],
    [
      (info) => {
        info.path = nativeArtifacts('win32', 'x64', f.version, 'pro').installer
      },
      /完整更新/u,
    ],
    [
      (info) => {
        info.velarosCore.seedId = 'b'.repeat(64)
      },
      /共享核心包/u,
    ],
    [
      (info) => {
        info.velarosCore.profile = 'pro'
      },
      /共享核心包/u,
    ],
  ]) {
    const info = yaml.load(original)
    change(info)
    await writeFile(yml, yaml.dump(info))
    await assert.rejects(f.stage('win32-x64'), expected)
  }
  await writeFile(yml, original)
  await writeFile(join(directory, coreArtifactName('win32', 'x64', f.version)), 'other core')
  await assert.rejects(f.stage('win32-x64'), /共享核心包/u)
  assert.equal(f.client.release, null)
})

test('finalization refuses mixed versions, commits, channels, file roles and incomplete or conflicting product rows', async (t) => {
  const f = await fixture(t)
  await f.stage('linux-x64')
  const stage = f.client.assets.find((a) => a.name.startsWith('staged-'))
  const original = Buffer.from(stage.content)
  for (const [change, expected] of [
    [
      (m) => {
        m.version = '0.0.1'
      },
      /版本不匹配/u,
    ],
    [
      (m) => {
        m.artifacts[0].version = '0.0.1'
      },
      /版本|身份/u,
    ],
    [
      (m) => {
        m.sourceCommit = 'b'.repeat(40)
      },
      /source commit/u,
    ],
    [
      (m) => {
        m.channel = 'canary'
      },
      /版本不匹配/u,
    ],
    [
      (m) => {
        m.softwareProduct = 'desktop'
      },
      /结构或版本不匹配/u,
    ],
    [
      (m) => {
        m.releaseNotes.pop()
      },
      /更新说明/u,
    ],
    [
      (m) => {
        m.artifacts = m.artifacts.filter((a) => a.softwareProduct === 'desktop')
      },
      /缺少发布文件/u,
    ],
    [
      (m) => {
        const lite = m.artifacts.find(
          (a) => a.artifactRole === 'installer' && a.softwareProduct === 'desktop-lite'
        )
        lite.softwareProduct = 'desktop'
      },
      /发布文件不属于/u,
    ],
    [
      (m) => {
        m.artifacts.find((a) => a.artifactRole === 'update-package').artifactRole = 'installer'
      },
      /角色或格式/u,
    ],
    [
      (m) => {
        m.artifacts.find((a) => a.artifactRole === 'update-package').sha256 = '0'.repeat(64)
      },
      /共享核心包/u,
    ],
  ]) {
    const manifest = JSON.parse(original)
    change(manifest)
    stage.content = Buffer.from(JSON.stringify(manifest))
    await assert.rejects(f.finalize(), expected)
    assert.equal(
      f.client.assets.some((a) => a.name.startsWith('candidate-')),
      false
    )
  }
  stage.content = original
  await assert.rejects(f.stage('win32-x64', '--channel', 'canary'), /候选状态不符/u)
  const remote = f.client.assets.find((a) => a.name.startsWith('VelarOS-Core-'))
  remote.sha256 = '0'.repeat(64)
  await assert.rejects(f.finalize(), /已存在但内容变化/u)
})

test('the Mac entry builds both once, resumes interrupted staging from its local receipt, then reuses the remote stage', async (t) => {
  const f = await fixture(t)
  const { directory, attestationsPath } = f.native.get('darwin-arm64')
  await assert.rejects(
    f.invoke('--dry-run', '--stage-platform', 'darwin-arm64', '--installers-dir', directory),
    /缺少真实 macOS 校验 attestation/u
  )
  await f.stage('darwin-arm64', '--dry-run')
  assert.equal(f.client.release, null)
  const report = JSON.parse(await readFile(attestationsPath, 'utf8'))
  const files = Object.entries(report.artifacts)
  const commands = []
  const launch = (failSmoke = false) =>
    stageMacReleaseCandidates(
      {
        channel: f.channel,
        dryRun: false,
        sourceRepository: 'fixture/desktop',
        sourceCommit: f.sourceCommit,
        runCommand: async (...invocation) => {
          commands.push(invocation)
          if (failSmoke && invocation[1][0] === 'test') throw new Error('native media smoke failed')
        },
      },
      {
        host: { platform: 'darwin', arch: 'arm64' },
        client: f.client,
        probe: { assertPublicRepository: async () => {}, hasCompleteCandidate: async () => false },
        usePreviousRuntime: ({ version, channel }, build) => {
          assert.equal(version, f.version)
          assert.equal(channel, f.channel)
          return build('/verified/signed-node-runtime')
        },
        installersDirectory: directory,
        manifestDirectory: join(dirname(f.catalogPath), 'mac-manifests'),
        readAttestations: async (path) => {
          const profile = basename(path).split('-')[1]
          return JSON.stringify({
            schemaVersion: 1,
            artifacts: Object.fromEntries(
              files.filter(
                ([name]) =>
                  name.startsWith('VelarOS-Core-') ||
                  name.includes(profile === 'lite' ? '-Lite-' : '-Pro-')
              )
            ),
          })
        },
      }
    )
  await assert.rejects(launch(true), /native media smoke failed/u)
  assert.deepEqual(f.client.uploads, [])
  commands.length = 0
  await writeFile(join(directory, 'VelarOS-Pro-0.0.1-arm64.dmg'), 'old retained installer')
  const upload = f.client.uploadAsset.bind(f.client)
  f.client.uploadAsset = async (id, artifact) => {
    if (artifact.fileName.startsWith('VelarOS-Pro-')) {
      f.client.uploadAsset = upload
      throw new Error('staging interrupted')
    }
    return upload(id, artifact)
  }
  await assert.rejects(launch(), /staging interrupted/u)
  assert.equal((await launch()).softwareBuilt, false)
  assert.equal((await launch()).softwareBuilt, false)
  assert.deepEqual(commands, [
    [
      'bun',
      ['run', 'scripts:run', 'package:mac:both'],
      {
        env: {
          VELAROS_DESKTOP_UPDATE_CHANNEL: f.channel,
          VELAROS_DESKTOP_UPDATES: 'core',
          VELAROS_DESKTOP_PREVIOUS_MAC_PACKAGES: '/verified/signed-node-runtime',
        },
      },
    ],
    [
      'bun',
      ['test', './tests/scripts/publishing/nativeDesktopMedia.test.ts'],
      { env: { VELAROS_TEST_DESKTOP_MEDIA: directory } },
    ],
  ])
  assert.equal(f.client.uploads.filter((name) => name.startsWith('VelarOS-Core-')).length, 1)
  assert.equal(
    f.client.uploads.some((name) => name.includes('0.0.1')),
    false
  )
})
