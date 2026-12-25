// 用途：以磁盘上的小型原生产物和内存 Release API 测试正式 stage / finalize 入口。
import { createHash, generateKeyPairSync } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import yaml from 'js-yaml'
import {
  coreArtifactName,
  nativeArtifacts,
  releaseMetadataName,
} from '../../../../scripts/build/desktopProfile.mjs'
import {
  desktopEditions,
  desktopPlatformFiles,
  nativePlatformKeys,
  softwareArtifactRule,
} from '../../../../scripts/publishing/desktopReleaseLayout.mjs'
import { parseArguments, run } from '../../../../scripts/publishing/publishReleaseCandidates.mjs'

export class FakeGitHubClient {
  constructor(channel = "stable") {
    this.draft = channel === "canary"
    this.release = null
    this.assets = []
    this.uploads = []
    this.deletes = []
    this.nextAssetId = 100
  }

  async assertPublicRepository() {}

  async getReleaseByTag() {
    return this.release
  }

  async createCandidateRelease() {
    this.release = { id: 7, draft: this.draft, prerelease: true }
    return this.release
  }

  async listReleaseAssets() {
    return this.assets
  }

  async remoteAssetSha256(asset) {
    return asset.sha256
  }

  async uploadAsset(_releaseId, artifact) {
    if (this.assets.some((asset) => asset.name === artifact.fileName))
      throw new Error(`duplicate upload: ${artifact.fileName}`)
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

export async function desktopReleaseFixture(root, channel = 'stable') {
  const manifest = new URL('../../../../package.json', import.meta.url)
  const { version } = JSON.parse(await readFile(manifest, 'utf8'))
  const sourceCommit = 'c'.repeat(40)
  const client = new FakeGitHubClient(channel)
  const keys = generateKeyPairSync('ed25519')
  const signingOptions = {
    keyId: 'local-fixture',
    privateKeyBase64: keys.privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
  }
  const catalogPath = join(root, 'candidate-catalog.json')
  const native = new Map()
  for (const key of nativePlatformKeys) {
    const [platform, arch] = key.split('-')
    const directory = join(root, key)
    const reports = new Map()
    const files = new Map()
    await mkdir(directory, { recursive: true })
    for (const fileName of desktopPlatformFiles(platform, arch, version).keys()) {
      if (!fileName.endsWith('.yml')) files.set(fileName, Buffer.from(`fixture ${key} ${fileName}`))
    }
    function record(url) {
      const bytes = files.get(url)
      return {
        url,
        size: bytes.length,
        sha512: createHash('sha512').update(bytes).digest('base64'),
      }
    }
    for (const { profile } of desktopEditions) {
      const { installer, update, metadata } = nativeArtifacts(platform, arch, version, profile)
      const name = releaseMetadataName(metadata, version, profile, 'core')
      const full = [installer, update].filter(Boolean).map(record)
      const fallback = platform === 'darwin' ? full.at(-1) : full[0]
      const core = coreArtifactName(platform, arch, version)
      files.set(
        name,
        Buffer.from(
          yaml.dump({
            version,
            files: full,
            path: fallback.url,
            sha512: fallback.sha512,
            velarosCore: { profile, seedId: 'f'.repeat(64), ...record(core) },
          })
        )
      )
    }
    for (const [name, bytes] of files) {
      await writeFile(join(directory, name), bytes)
      const { format } = softwareArtifactRule(name)
      reports.set(name, {
        sha256: createHash('sha256').update(bytes).digest('hex'),
        signatureStatus: ['zip', 'dmg'].includes(format) ? 'notarized' : 'verified',
      })
    }
    const attestationsPath = join(directory, 'mac-test-attestations.json')
    if (platform === 'darwin')
      await writeFile(
        attestationsPath,
        JSON.stringify({ schemaVersion: 1, artifacts: Object.fromEntries(reports) })
      )
    native.set(key, { directory, attestationsPath })
  }
  const invoke = (...args) =>
    run(
      {
        ...parseArguments([
          '--repository',
          'fixture/releases',
          '--channel',
          channel,
          '--source-commit',
          sourceCommit,
          '--catalog',
          catalogPath,
          ...args,
        ]),
        token: 'offline-fixture',
      },
      { client, signingOptions }
    )
  function stage(key, ...args) {
    const { directory, attestationsPath } = native.get(key)
    return invoke(
      '--stage-platform',
      key,
      '--installers-dir',
      directory,
      ...(key.startsWith('darwin') ? ['--attestations', attestationsPath] : []),
      ...args
    )
  }
  return {
    client,
    native,
    version,
    channel,
    sourceCommit,
    publicKey: keys.publicKey,
    catalogPath,
    stage,
    invoke,
    finalize: (...keys) =>
      invoke('--finalize-staged', ...keys.flatMap((key) => ['--require-staged-platform', key])),
  }
}
