#!/usr/bin/env node
// 用途：在原生构建前检查公开 GitHub Release；完整同版本直接复用，避免重复构建/上传。
import { createHash, createPrivateKey, createPublicKey, verify } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { canonicalJson } from './canonicalJson.mjs'
import {
  desktopEditions,
  nativePlatformKeys,
  physicalDesktopArtifacts,
} from './desktopReleaseLayout.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const API_VERSION = '2022-11-28'

function parseCatalogVerificationConfig({
  privateKeyBase64 = process.env.VELAROS_RELEASE_ATTESTATION_PRIVATE_KEY ?? '',
  keyId = process.env.VELAROS_RELEASE_ATTESTATION_KEY_ID ?? '',
  publicKeys = process.env.VELAROS_RELEASE_ATTESTATION_PUBLIC_KEYS ?? '',
} = {}) {
  const keys = new Map()
  const normalizedPrivateKey = privateKeyBase64.replace(/\s+/gu, '')
  const normalizedKeyId = keyId.trim()
  if (Boolean(normalizedPrivateKey) !== Boolean(normalizedKeyId)) {
    throw new Error(
      'VELAROS_RELEASE_ATTESTATION_PRIVATE_KEY 与 VELAROS_RELEASE_ATTESTATION_KEY_ID 必须同时配置'
    )
  }
  if (normalizedPrivateKey) {
    if (!/^[A-Za-z0-9._-]{1,64}$/u.test(normalizedKeyId)) {
      throw new Error('VELAROS_RELEASE_ATTESTATION_KEY_ID 格式无效')
    }
    try {
      const privateKey = createPrivateKey({
        key: Buffer.from(normalizedPrivateKey, 'base64'),
        format: 'der',
        type: 'pkcs8',
      })
      if (privateKey.asymmetricKeyType !== 'ed25519') throw new Error('not ed25519')
      keys.set(normalizedKeyId, createPublicKey(privateKey))
    } catch {
      throw new Error('Release attestation private key 不是有效 Ed25519 PKCS8 DER')
    }
  }

  for (const entry of publicKeys
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)) {
    const separator = entry.indexOf(':')
    if (separator <= 0 || separator === entry.length - 1) {
      throw new Error('VELAROS_RELEASE_ATTESTATION_PUBLIC_KEYS 格式无效')
    }
    const keyId = entry.slice(0, separator)
    let publicKey
    try {
      publicKey = createPublicKey({
        key: Buffer.from(entry.slice(separator + 1), 'base64'),
        format: 'der',
        type: 'spki',
      })
      if (publicKey.asymmetricKeyType !== 'ed25519') throw new Error('not ed25519')
    } catch {
      throw new Error(`Release catalog 公钥 ${keyId} 不是有效 Ed25519 SPKI`)
    }
    const existing = keys.get(keyId)
    if (
      existing &&
      !existing
        .export({ format: 'der', type: 'spki' })
        .equals(publicKey.export({ format: 'der', type: 'spki' }))
    ) {
      throw new Error(`Release catalog 公钥 ${keyId} 与当前私钥派生公钥冲突`)
    }
    if (!existing) keys.set(keyId, publicKey)
  }
  return {
    currentKeyId: normalizedPrivateKey ? normalizedKeyId : null,
    trustedKeys: keys,
  }
}

class GitHubReleaseProbe {
  constructor({
    repository,
    token,
    request = fetch,
    trustedCatalogKeys,
    catalogVerification = trustedCatalogKeys
      ? { currentKeyId: '__injected_test_key__', trustedKeys: trustedCatalogKeys }
      : parseCatalogVerificationConfig(),
  }) {
    this.repository = repository
    this.token = token
    this.request = request
    this.currentCatalogKeyAvailable = Boolean(catalogVerification.currentKeyId)
    this.trustedCatalogKeys = catalogVerification.trustedKeys
  }

  async api(path, acceptedStatuses = [200]) {
    const response = await this.request(`https://api.github.com${path}`, {
      headers: {
        Accept: 'application/vnd.github+json',
        Authorization: `Bearer ${this.token}`,
        'X-GitHub-Api-Version': API_VERSION,
        'User-Agent': 'velaros-release-build-planner',
      },
    })
    if (!acceptedStatuses.includes(response.status)) {
      throw new Error(
        `GitHub API ${path} 返回 ${response.status}: ${(await response.text()).slice(0, 300)}`
      )
    }
    return response.status === 404 ? null : response.json()
  }

  async assertPublicRepository() {
    const repository = await this.api(`/repos/${this.repository}`)
    if (repository.private !== false || repository.visibility !== 'public') {
      throw new Error(`拒绝发布：目标仓库 ${this.repository} 不是 public`)
    }
  }

  async releaseByTag(tag) {
    return this.api(
      `/repos/${this.repository}/releases/tags/${encodeURIComponent(tag)}`,
      [200, 404]
    )
  }

  async releaseAssets(releaseId) {
    const assets = []
    for (let page = 1; ; page += 1) {
      const batch = await this.api(
        `/repos/${this.repository}/releases/${releaseId}/assets?per_page=100&page=${page}`
      )
      assets.push(...batch)
      if (batch.length < 100) return assets
    }
  }

  async readAsset(asset) {
    const response = await this.request(asset.url, {
      headers: {
        Accept: 'application/octet-stream',
        Authorization: `Bearer ${this.token}`,
        'X-GitHub-Api-Version': API_VERSION,
        'User-Agent': 'velaros-release-build-planner',
      },
    })
    if (response.status !== 200) {
      throw new Error(`GitHub Release 资产 ${asset.name} 返回 ${response.status}`)
    }
    return Buffer.from(await response.arrayBuffer())
  }

  async readJsonAsset(asset) {
    return JSON.parse((await this.readAsset(asset)).toString('utf8'))
  }

  async remoteAssetSha256(asset) {
    if (typeof asset.digest === 'string' && /^sha256:[a-f0-9]{64}$/u.test(asset.digest)) {
      return asset.digest.slice('sha256:'.length)
    }
    return createHash('sha256')
      .update(await this.readAsset(asset))
      .digest('hex')
  }

  async hasCompleteCandidate(
    tag,
    manifestPattern,
    { requireAllNativePlatforms = false, paired = false, sourceCommit } = {}
  ) {
    const release = await this.releaseByTag(tag)
    if (!release) return false
    if (release.draft || !release.prerelease) {
      throw new Error(`${tag} 已存在但不是 published prerelease candidate`)
    }
    const assets = await this.releaseAssets(release.id)
    const completionAsset = assets.find((asset) => manifestPattern.test(asset.name))
    if (!completionAsset) return false
    const catalogName = completionAsset.name.replace(/^candidate-/u, 'catalog-')
    const catalogAsset = assets.find((asset) => asset.name === catalogName)
    // A marker from an interrupted legacy finalization is intentionally incomplete.
    if (!catalogAsset) return false
    const [completion, catalog] = await Promise.all([
      this.readJsonAsset(completionAsset),
      this.readJsonAsset(catalogAsset),
    ])
    if (completionAsset.name !== `candidate-${tag}-${completion.channel}.json`)
      throw new Error(`${tag} 完成回执的通道与文件名不一致`)
    const complete = await this.assertCompleteCandidate({
      tag,
      completion,
      catalog,
      assets,
      paired,
      sourceCommit,
    })
    if (!complete || !requireAllNativePlatforms) return complete
    const installers = new Set(
      catalog.artifacts
        .filter((artifact) => artifact.kind === 'software' && artifact.artifactRole === 'installer')
        .map((artifact) => `${artifact.platform}-${artifact.arch}`)
    )
    return nativePlatformKeys.every((platform) => installers.has(platform))
  }

  async assertCompleteCandidate({
    tag,
    completion,
    catalog,
    assets,
    paired = false,
    sourceCommit,
  }) {
    if (
      completion?.schemaVersion !== 1 ||
      completion.state !== 'candidate' ||
      completion.kind !== 'software' ||
      typeof completion.version !== 'string' ||
      typeof completion.channel !== 'string' ||
      !Array.isArray(completion.artifacts) ||
      completion.artifacts.length === 0 ||
      catalog?.schemaVersion !== 2 ||
      !Array.isArray(catalog.artifacts) ||
      catalog.artifacts.length !== completion.artifacts.length
    ) {
      throw new Error(`${tag} completion receipt 或 catalog 结构无效`)
    }
    const includesLite = catalog.artifacts.some((row) => row.softwareProduct === 'desktop-lite')
    if (paired && !includesLite) return false
    const catalogArtifacts = catalog.artifacts.map(
      ({ assetId, channel, githubTag, sourceCommit, softwareProduct, ...artifact }) =>
        includesLite ? { ...artifact, softwareProduct } : artifact
    )
    if (
      tag !== `desktop-v${completion.version}` ||
      canonicalJson(completion.artifacts) !== canonicalJson(catalogArtifacts) ||
      canonicalJson(completion.releaseNotes ?? []) !== canonicalJson(catalog.releaseNotes ?? [])
    ) {
      throw new Error(`${tag} completion receipt 与 signed catalog 不一致`)
    }

    // A planner without the held signing key cannot promote a receipt to complete.
    if (!this.currentCatalogKeyAvailable) return false
    const attestation = catalog.attestation
    if (
      attestation?.algorithm !== 'ed25519' ||
      typeof attestation.keyId !== 'string' ||
      !/^[A-Za-z0-9_-]{86}$/u.test(attestation.signature ?? '')
    ) {
      throw new Error(`${tag} signed catalog 缺少有效 Ed25519 attestation`)
    }
    const publicKey = this.trustedCatalogKeys.get(attestation.keyId)
    const { attestation: _attestation, ...payload } = catalog
    if (
      !publicKey ||
      !verify(
        null,
        Buffer.from(canonicalJson(payload)),
        publicKey,
        Buffer.from(attestation.signature, 'base64url')
      )
    ) {
      throw new Error(`${tag} signed catalog 验签失败`)
    }

    const commit = sourceCommit ?? catalog.artifacts[0].sourceCommit
    for (const row of catalog.artifacts) {
      if (
        row.kind !== completion.kind ||
        row.version !== completion.version ||
        row.channel !== completion.channel ||
        row.githubTag !== tag ||
        !/^[a-f0-9]{7,64}$/u.test(row.sourceCommit ?? '') ||
        row.sourceCommit !== commit
      ) {
        throw new Error(
          `${tag}/${String(row.fileName)} signed catalog 的版本、渠道或 source commit 不一致`
        )
      }
    }
    let physical = catalog.artifacts
    if (includesLite) {
      if (
        catalog.releaseNotes?.length !== desktopEditions.length ||
        !desktopEditions.every(({ softwareProduct }) =>
          catalog.releaseNotes.some(
            (note) =>
              note.softwareProduct === softwareProduct && note.version === completion.version
          )
        )
      ) {
        throw new Error(`${tag} 双规格更新说明不完整`)
      }
      const platforms = new Set(catalog.artifacts.map((row) => `${row.platform}-${row.arch}`))
      physical = [...platforms].flatMap((key) => {
        const [platform, arch] = key.split('-')
        const rows = catalog.artifacts.filter(
          (row) => row.platform === platform && row.arch === arch
        )
        return physicalDesktopArtifacts(rows, platform, arch, completion.version)
      })
    }
    const assetsByName = new Map(assets.map((asset) => [asset.name, asset]))
    const artifactNames = new Set()
    const artifactIds = new Set()
    for (const artifact of physical) {
      const remote = assetsByName.get(artifact.fileName)
      if (
        artifactNames.has(artifact.fileName) ||
        artifactIds.has(String(artifact.assetId)) ||
        !remote ||
        String(remote.id) !== String(artifact.assetId) ||
        remote.size !== artifact.sizeBytes ||
        !/^[a-f0-9]{64}$/u.test(artifact.sha256) ||
        (await this.remoteAssetSha256(remote)) !== artifact.sha256
      ) {
        throw new Error(`${tag}/${String(artifact.fileName)} 远端资产与 signed catalog 不一致`)
      }
      artifactNames.add(artifact.fileName)
      artifactIds.add(String(artifact.assetId))
    }
    return true
  }
}

async function createBuildPlan({
  channel = 'stable',
  dryRun,
  probe,
  replaceExisting = false,
  sourceCommit,
}) {
  const packageJson = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8'))
  const desktopVersion = packageJson.version
  if (typeof desktopVersion !== 'string' || !/^[0-9][0-9A-Za-z.+_-]*$/u.test(desktopVersion)) {
    throw new Error('package.json version 无效')
  }
  if (!dryRun) await probe.assertPublicRepository()

  const softwareTag = `desktop-v${desktopVersion}`
  const softwareCompleteForChannel = dryRun
    ? false
    : await probe.hasCompleteCandidate(
        softwareTag,
        new RegExp(`^candidate-desktop-v${escapeRegExp(desktopVersion)}-${channel}\\.json$`, 'u'),
        {
          requireAllNativePlatforms: true,
          paired: true,
          sourceCommit: replaceExisting ? undefined : sourceCommit,
        }
      )
  const conflictingChannels = ['stable', 'beta', 'canary'].filter(
    (candidateChannel) => candidateChannel !== channel
  )
  if (
    !dryRun &&
    !softwareCompleteForChannel &&
    (await probe.hasCompleteCandidate(
      softwareTag,
      new RegExp(
        `^candidate-desktop-v${escapeRegExp(desktopVersion)}-(?:${conflictingChannels.join('|')})\\.json$`,
        'u'
      )
    ))
  ) {
    throw new Error(
      `${softwareTag} 已固定为其他 Desktop 更新通道；请提升版本后按 ${channel} 重新构建`
    )
  }
  const softwareComplete = !replaceExisting && softwareCompleteForChannel

  return {
    schemaVersion: 1,
    mode: replaceExisting
      ? 'forced-software-replacement'
      : dryRun
        ? 'build-validation'
        : 'remote-version-check',
    software: {
      version: desktopVersion,
      channel,
      tag: softwareTag,
      needed: !softwareComplete,
      replaceExisting,
    },
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

export { GitHubReleaseProbe, createBuildPlan, parseCatalogVerificationConfig }
