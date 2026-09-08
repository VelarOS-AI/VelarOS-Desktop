#!/usr/bin/env node
// 用途：在原生构建前检查公开 GitHub Release；完整同版本直接复用，避免重复构建/上传。
import { createHash, createPrivateKey, createPublicKey, verify } from 'node:crypto'
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { getResourcePluginCatalog } from '../build/resourcePluginCatalog.mjs'
import { resolveGeneratedPath } from '../generatedPaths.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const API_VERSION = '2022-11-28'
const repositoryPattern = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u
const NATIVE_SOFTWARE_PLATFORMS = ['darwin-arm64', 'win32-x64', 'linux-x64']

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => [key, canonicalize(value[key])])
  )
}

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

function parseArguments(argv) {
  const options = {
    channel: 'stable',
    repository: process.env.VELAROS_RELEASE_REPOSITORY ?? '',
    token: process.env.VELAROS_RELEASE_REPO_TOKEN ?? '',
    dryRun: false,
    replaceExisting: false,
    githubOutput: process.env.GITHUB_OUTPUT ?? '',
    planPath: resolveGeneratedPath(repoRoot, 'releaseMetadata', 'release-build-plan.json'),
  }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--dry-run') {
      options.dryRun = true
      continue
    }
    if (argument === '--replace-existing') {
      options.replaceExisting = true
      continue
    }
    const value = argv[index + 1]
    if (!value || value.startsWith('--')) throw new Error(`${argument} 缺少参数值`)
    index += 1
    if (argument === '--channel') options.channel = value
    else if (argument === '--repository') options.repository = value
    else if (argument === '--github-output') options.githubOutput = resolve(value)
    else if (argument === '--plan') options.planPath = resolve(value)
    else throw new Error(`未知参数：${argument}`)
  }
  if (!options.dryRun && !repositoryPattern.test(options.repository)) {
    throw new Error('目标仓库必须使用 owner/repository 格式')
  }
  if (!new Set(['stable', 'canary']).has(options.channel)) {
    throw new Error('--channel 只支持 stable / canary')
  }
  if (!options.dryRun && !options.token) throw new Error('缺少 VELAROS_RELEASE_REPO_TOKEN')
  return options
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

  async hasCompleteCandidate(tag, manifestPattern, { requireAllNativePlatforms = false } = {}) {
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
    const complete = await this.assertCompleteCandidate({ tag, completion, catalog, assets })
    if (!complete || !requireAllNativePlatforms) return complete
    const installers = new Set(
      catalog.artifacts
        .filter((artifact) => artifact.kind === 'software' && artifact.artifactRole === 'installer')
        .map((artifact) => `${artifact.platform}-${artifact.arch}`)
    )
    return NATIVE_SOFTWARE_PLATFORMS.every((platform) => installers.has(platform))
  }

  async assertCompleteCandidate({ tag, completion, catalog, assets }) {
    if (
      completion?.schemaVersion !== 1 ||
      completion.state !== 'candidate' ||
      !new Set(['software', 'plugin']).has(completion.kind) ||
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
    const completionArtifacts = completion.artifacts.map((artifact) => canonicalize(artifact))
    const catalogArtifacts = catalog.artifacts.map(
      ({
        assetId: _assetId,
        channel: _channel,
        githubTag: _tag,
        sourceCommit: _source,
        softwareProduct: _product,
        ...artifact
      }) => canonicalize(artifact)
    )
    if (JSON.stringify(completionArtifacts) !== JSON.stringify(catalogArtifacts)) {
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
        Buffer.from(JSON.stringify(canonicalize(payload))),
        publicKey,
        Buffer.from(attestation.signature, 'base64url')
      )
    ) {
      throw new Error(`${tag} signed catalog 验签失败`)
    }

    const assetsByName = new Map(assets.map((asset) => [asset.name, asset]))
    const artifactNames = new Set()
    const artifactIds = new Set()
    for (const artifact of catalog.artifacts) {
      const remote = assetsByName.get(artifact.fileName)
      if (
        artifact.kind !== completion.kind ||
        artifact.version !== completion.version ||
        artifact.channel !== completion.channel ||
        artifact.githubTag !== tag ||
        (artifact.pluginId ?? null) !== (completion.pluginId ?? null) ||
        !/^[a-f0-9]{7,64}$/u.test(artifact.sourceCommit ?? '') ||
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

async function createBuildPlan({ channel = 'stable', dryRun, probe, replaceExisting = false }) {
  const packageJson = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8'))
  const desktopVersion = packageJson.version
  if (typeof desktopVersion !== 'string' || !/^[0-9][0-9A-Za-z.+_-]*$/u.test(desktopVersion)) {
    throw new Error('package.json version 无效')
  }
  const plugins = await getResourcePluginCatalog()
  if (!dryRun) await probe.assertPublicRepository()

  const softwareTag = `desktop-v${desktopVersion}`
  const softwareCompleteForChannel = dryRun
    ? false
    : await probe.hasCompleteCandidate(
        softwareTag,
        new RegExp(`^candidate-desktop-v${escapeRegExp(desktopVersion)}-${channel}\\.json$`, 'u'),
        { requireAllNativePlatforms: true }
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

  const pluginPlans = []
  for (const plugin of plugins) {
    const tag = `plugin-${plugin.id}-v${plugin.version}`
    const complete = dryRun
      ? false
      : await probe.hasCompleteCandidate(
          tag,
          new RegExp(
            `^candidate-plugin-${escapeRegExp(plugin.id)}-v${escapeRegExp(plugin.version)}-(?:stable|beta|canary)\\.json$`,
            'u'
          )
        )
    pluginPlans.push({ id: plugin.id, version: plugin.version, tag, needed: !complete })
  }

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
    plugins: pluginPlans,
  }
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

function githubOutputs(plan) {
  const pluginIds = plan.plugins.filter(({ needed }) => needed).map(({ id }) => id)
  return {
    software_needed: String(plan.software.needed),
    plugins_needed: String(pluginIds.length > 0),
    plugin_ids: pluginIds.join(' '),
    all_existing: String(!plan.software.needed && pluginIds.length === 0),
  }
}

async function run(options) {
  const probe = options.dryRun
    ? null
    : new GitHubReleaseProbe({ repository: options.repository, token: options.token })
  const plan = await createBuildPlan({
    channel: options.channel,
    dryRun: options.dryRun,
    probe,
    replaceExisting: options.replaceExisting,
  })
  await mkdir(dirname(options.planPath), { recursive: true })
  await writeFile(options.planPath, `${JSON.stringify(plan, null, 2)}\n`)

  const outputs = githubOutputs(plan)
  if (options.githubOutput) {
    await appendFile(
      options.githubOutput,
      `${Object.entries(outputs)
        .map(([key, value]) => `${key}=${value}`)
        .join('\n')}\n`
    )
  }
  console.log(
    `release build plan: software=${outputs.software_needed}, plugins=${outputs.plugin_ids || 'none'}`
  )
  if (outputs.all_existing === 'true') {
    console.log(
      'all versions already have complete GitHub candidates; no native build or upload needed'
    )
  }
  return plan
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  run(parseArguments(process.argv.slice(2))).catch((error) => {
    console.error(`✗ ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  })
}

export {
  GitHubReleaseProbe,
  createBuildPlan,
  githubOutputs,
  parseArguments,
  parseCatalogVerificationConfig,
  run,
}
