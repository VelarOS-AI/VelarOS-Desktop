#!/usr/bin/env node
// 用途：把已构建的软件安装包和插件归档幂等上传为私有 GitHub prerelease 候选，并生成 Cloud 导入清单。
import { createHash, createPrivateKey, sign as signBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const DEFAULT_INSTALLERS_DIRECTORY = join(repoRoot, 'release-candidates', 'installers')
const DEFAULT_PLUGINS_DIRECTORY = join(repoRoot, 'release-candidates', 'plugins')
const DEFAULT_CATALOG_PATH = join(repoRoot, 'dist-release', 'candidate-catalog.json')
const API_VERSION = '2022-11-28'
const CANDIDATE_MANIFEST_SCHEMA_VERSION = 1
const CATALOG_SCHEMA_VERSION = 1
const ALLOWED_CHANNELS = new Set(['stable', 'beta', 'canary'])
const ALLOWED_KINDS = new Set(['all', 'software', 'plugins'])
const ALLOWED_SOFTWARE_PLATFORM_KEYS = new Set([
  'darwin-arm64',
  'win32-x64',
  'linux-x64',
])
const ALLOWED_SIGNATURE_STATUSES = new Set(['unsigned', 'signed', 'notarized', 'verified'])
const SOFTWARE_INSTALLER_EXTENSIONS = new Map([
  ['.dmg', { platform: 'darwin', artifactRole: 'installer', format: 'dmg' }],
  ['.exe', { platform: 'win32', artifactRole: 'installer', format: 'exe' }],
  ['.AppImage', { platform: 'linux', artifactRole: 'installer', format: 'appimage' }],
  ['.zip', { platform: 'darwin', artifactRole: 'update-package', format: 'zip' }],
  ['.yml', { platform: null, artifactRole: 'update-metadata', format: 'yml' }],
  ['.blockmap', { platform: null, artifactRole: 'update-metadata', format: 'blockmap' }],
])

function parseArguments(argv) {
  const options = {
    repository: process.env.VELAROS_RELEASE_REPOSITORY ?? '',
    token: process.env.VELAROS_RELEASE_REPO_TOKEN ?? '',
    sourceCommit: process.env.GITHUB_SHA ?? '',
    sourceRepository: process.env.GITHUB_REPOSITORY ?? '',
    installersDirectory: DEFAULT_INSTALLERS_DIRECTORY,
    pluginsDirectory: DEFAULT_PLUGINS_DIRECTORY,
    catalogPath: DEFAULT_CATALOG_PATH,
    attestationsPath: '',
    channel: 'stable',
    kind: 'all',
    platformKey: '',
    pluginId: '',
    dryRun: false,
  }

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    if (argument === '--dry-run') {
      options.dryRun = true
      continue
    }
    if (argument === '--help') {
      options.help = true
      continue
    }

    const value = argv[index + 1]
    if (!value || value.startsWith('--')) throw new Error(`${argument} 缺少参数值`)
    index += 1
    switch (argument) {
      case '--repository':
        options.repository = value
        break
      case '--source-commit':
        options.sourceCommit = value
        break
      case '--source-repository':
        options.sourceRepository = value
        break
      case '--installers-dir':
        options.installersDirectory = resolve(value)
        break
      case '--plugins-dir':
        options.pluginsDirectory = resolve(value)
        break
      case '--catalog':
        options.catalogPath = resolve(value)
        break
      case '--attestations':
        options.attestationsPath = resolve(value)
        break
      case '--channel':
        options.channel = value
        break
      case '--kind':
        options.kind = value
        break
      case '--platform':
        options.platformKey = value
        break
      case '--plugin-id':
        options.pluginId = value
        break
      default:
        throw new Error(`未知参数：${argument}`)
    }
  }

  if (!ALLOWED_CHANNELS.has(options.channel)) {
    throw new Error(`--channel 只支持 ${[...ALLOWED_CHANNELS].join(' / ')}`)
  }
  if (!ALLOWED_KINDS.has(options.kind)) {
    throw new Error(`--kind 只支持 ${[...ALLOWED_KINDS].join(' / ')}`)
  }
  if (options.platformKey && !ALLOWED_SOFTWARE_PLATFORM_KEYS.has(options.platformKey)) {
    throw new Error(`--platform 只支持 ${[...ALLOWED_SOFTWARE_PLATFORM_KEYS].join(' / ')}`)
  }
  if (options.platformKey && options.kind !== 'software') {
    throw new Error('--platform 只能与 --kind software 一起使用')
  }
  if (options.pluginId && options.kind !== 'plugins') {
    throw new Error('--plugin-id 只能与 --kind plugins 一起使用')
  }
  if (options.pluginId && !/^[a-z0-9][a-z0-9_-]*$/u.test(options.pluginId)) {
    throw new Error('--plugin-id 格式无效')
  }
  if (options.repository && !/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/u.test(options.repository)) {
    throw new Error('目标仓库必须使用 owner/repository 格式')
  }
  return options
}

function printHelp() {
  console.log(`
VelarOS 私有 Release 候选上传器

用法：
  bun run release:candidates --dry-run [选项]
  bun run release:candidates [选项]

选项：
  --dry-run                 只生成本地计划，不访问或修改 GitHub
  --repository OWNER/REPO  私有二进制仓库（也可用 VELAROS_RELEASE_REPOSITORY）
  --installers-dir PATH    三个平台安装包目录
  --plugins-dir PATH       合并后的 dist-plugins 目录
  --catalog PATH           Cloud 候选导入 JSON 输出路径
  --attestations PATH      签名/公证验证步骤生成的 JSON；默认所有可执行产物为 unsigned
  --channel CHANNEL        stable / beta / canary，默认 stable
  --kind KIND              all / software / plugins，默认 all
  --platform PLATFORM      仅发布一个软件平台：darwin-arm64 / win32-x64 / linux-x64
  --plugin-id PLUGIN       仅发布一个插件
  --source-commit SHA      源提交（CI 默认 GITHUB_SHA）
  --source-repository REPO 源代码仓库（CI 默认 GITHUB_REPOSITORY）
`)
}

async function pathExists(path) {
  return stat(path).then(
    () => true,
    () => false
  )
}

async function sha256OfFile(path) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

async function sha256OfResponse(response) {
  if (!response.body) throw new Error('GitHub 资产下载响应没有内容')
  const hash = createHash('sha256')
  for await (const chunk of response.body) hash.update(chunk)
  return hash.digest('hex')
}

function isTrustedGitHubAssetHost(hostname) {
  return (
    hostname === 'github.com' ||
    hostname.endsWith('.github.com') ||
    hostname === 'githubusercontent.com' ||
    hostname.endsWith('.githubusercontent.com')
  )
}

async function collectFiles(root) {
  const files = []
  async function walk(directory) {
    const entries = await readdir(directory, { withFileTypes: true })
    for (const entry of entries) {
      const path = join(directory, entry.name)
      if (entry.isDirectory()) await walk(path)
      else if (entry.isFile()) files.push(path)
    }
  }
  await walk(root)
  return files.sort()
}

function splitPlatformKey(platformKey) {
  const separatorIndex = platformKey.lastIndexOf('-')
  if (separatorIndex <= 0 || separatorIndex === platformKey.length - 1) {
    throw new Error(`平台标识无效：${platformKey}`)
  }
  return {
    platform: platformKey.slice(0, separatorIndex),
    arch: platformKey.slice(separatorIndex + 1),
  }
}

function inferInstallerPlatform(filePath, installersDirectory) {
  const pathSegments = relative(installersDirectory, filePath).split(sep)
  const artifactDirectory = pathSegments.find((segment) => segment.startsWith('velaros-installer-'))
  if (artifactDirectory)
    return splitPlatformKey(artifactDirectory.slice('velaros-installer-'.length))

  const rule = SOFTWARE_INSTALLER_EXTENSIONS.get(extname(filePath))
  if (!rule) throw new Error(`无法从文件名判断安装包平台：${filePath}`)
  let platform = rule.platform
  if (!platform) {
    const fileName = basename(filePath).toLowerCase()
    if (fileName.includes('mac') || fileName.includes('.zip')) platform = 'darwin'
    else if (fileName.includes('linux')) platform = 'linux'
    else platform = 'win32'
  }
  const defaultArch = platform === 'darwin' ? 'arm64' : 'x64'
  return { platform, arch: defaultArch }
}

function softwareArtifactRule(filePath) {
  const rule = SOFTWARE_INSTALLER_EXTENSIONS.get(extname(filePath))
  if (!rule) throw new Error(`不支持的软件发布资产：${filePath}`)
  return rule
}

function versionedFileName(fileName, version) {
  if (fileName.includes(version)) return fileName
  const extension = extname(fileName)
  const stem = fileName.slice(0, -extension.length)
  return `${stem}-${version}${extension}`
}

function releaseAssetFileName(fileName) {
  const normalized = fileName
    .trim()
    .replace(/[^A-Za-z0-9._-]+/gu, '.')
    .replace(/^\.+|\.+$/gu, '')
  if (!normalized || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,255}$/u.test(normalized)) {
    throw new Error(`发布资产文件名无法规范化：${fileName}`)
  }
  return normalized
}

function validateVersion(version, label) {
  if (typeof version !== 'string' || !/^[0-9][0-9A-Za-z.+_-]*$/u.test(version)) {
    throw new Error(`${label} 版本号无效：${String(version)}`)
  }
  return version
}

function validateSourceCommit(sourceCommit) {
  if (sourceCommit && !/^[a-f0-9]{7,64}$/iu.test(sourceCommit)) {
    throw new Error('source commit 必须是 7–64 位十六进制 Git SHA')
  }
  return sourceCommit
}

async function createArtifact({
  path,
  fileName = basename(path),
  platform,
  arch,
  kind,
  pluginId,
  version,
  artifactRole,
  format,
}) {
  const [{ size }, sha256] = await Promise.all([stat(path), sha256OfFile(path)])
  return {
    path,
    fileName,
    platform,
    arch,
    kind,
    ...(pluginId ? { pluginId } : {}),
    version,
    artifactRole,
    format,
    sha256,
    sizeBytes: size,
    signatureStatus: 'unsigned',
  }
}

async function buildSoftwarePlan({ installersDirectory, version, channel, platformKey = '' }) {
  if (!(await pathExists(installersDirectory))) {
    throw new Error(`软件安装包目录不存在：${installersDirectory}`)
  }

  const files = (await collectFiles(installersDirectory)).filter((path) => {
    const extension = extname(path)
    if (!SOFTWARE_INSTALLER_EXTENSIONS.has(extension)) return false
    return extension !== '.yml' || basename(path).startsWith('latest')
  })
  if (files.length === 0) {
    throw new Error(
      `没有找到 .dmg / .zip / .exe / .AppImage / .yml / .blockmap：${installersDirectory}`
    )
  }

  const artifacts = []
  const platformRoleKeys = new Set()
  const releaseFileNames = new Set()
  for (const path of files) {
    const { platform, arch } = inferInstallerPlatform(path, installersDirectory)
    if (platformKey && `${platform}-${arch}` !== platformKey) continue
    const rule = softwareArtifactRule(path)
    const platformRoleKey = `${platform}-${arch}-${rule.artifactRole}-${rule.format}`
    // electron-builder 会同时为 macOS ZIP 更新包和 DMG 安装包生成 blockmap。
    // blockmap 以对应资产文件名区分；其他角色仍然必须保持平台内单例。
    if (rule.format !== 'blockmap' && platformRoleKeys.has(platformRoleKey)) {
      throw new Error(`同一软件版本只能有一个 ${platformRoleKey} 资产`)
    }
    platformRoleKeys.add(platformRoleKey)
    // GitHub 会把资产名中的空格和其他特殊字符改写为点号。发布前使用与
    // Cloud 合同一致的安全文件名，确保重跑查找、asset ID 和 catalog 完全一致。
    const fileName = releaseAssetFileName(versionedFileName(basename(path), version))
    if (releaseFileNames.has(fileName)) {
      throw new Error(`同一软件版本不能包含重名发布资产：${fileName}`)
    }
    releaseFileNames.add(fileName)
    artifacts.push(
      await createArtifact({
        path,
        fileName,
        platform,
        arch,
        kind: 'software',
        version,
        artifactRole: rule.artifactRole,
        format: rule.format,
      })
    )
  }
  if (artifacts.length === 0) {
    throw new Error(
      platformKey
        ? `没有找到 ${platformKey} 软件发布资产：${installersDirectory}`
        : `没有找到软件发布资产：${installersDirectory}`
    )
  }

  return {
    kind: 'software',
    version,
    channel,
    tag: `desktop-v${version}`,
    title: `VelarOS Desktop v${version} candidate`,
    ...(platformKey ? { platformKey } : {}),
    artifacts: artifacts.sort((left, right) => left.fileName.localeCompare(right.fileName)),
  }
}

async function buildPluginPlans({
  pluginsDirectory,
  channel,
  pluginId: requestedPluginId = '',
}) {
  const manifestPath = join(pluginsDirectory, 'manifest.json')
  if (!(await pathExists(manifestPath))) throw new Error(`插件 manifest 不存在：${manifestPath}`)
  const manifest = JSON.parse(await readFile(manifestPath, 'utf8'))
  if (!manifest.plugins || typeof manifest.plugins !== 'object') {
    throw new Error(`插件 manifest 结构无效：${manifestPath}`)
  }

  const plans = []
  for (const [pluginId, entry] of Object.entries(manifest.plugins).sort(([left], [right]) =>
    left.localeCompare(right)
  )) {
    if (requestedPluginId && pluginId !== requestedPluginId) continue
    if (!/^[a-z0-9][a-z0-9_-]*$/u.test(pluginId)) throw new Error(`插件 id 无效：${pluginId}`)
    const version = validateVersion(entry?.version, `插件 ${pluginId}`)
    const artifacts = []
    for (const [platformKey, platformArtifact] of Object.entries(entry.platforms ?? {}).sort(
      ([left], [right]) => left.localeCompare(right)
    )) {
      const { platform, arch } = splitPlatformKey(platformKey)
      const fileName = platformArtifact?.file
      if (typeof fileName !== 'string' || basename(fileName) !== fileName) {
        throw new Error(`插件 ${pluginId}/${platformKey} 文件名无效`)
      }
      if (!fileName.includes(version)) {
        throw new Error(`插件 ${pluginId}/${platformKey} 产物名未包含版本 ${version}`)
      }
      const artifact = await createArtifact({
        path: join(pluginsDirectory, fileName),
        fileName,
        platform,
        arch,
        kind: 'plugin',
        pluginId,
        version,
        artifactRole: 'plugin-package',
        format: 'tar.gz',
      })
      if (
        artifact.sha256 !== platformArtifact.sha256 ||
        artifact.sizeBytes !== platformArtifact.size
      ) {
        throw new Error(`插件 ${pluginId}/${platformKey} 与 manifest 的哈希或大小不一致`)
      }
      artifacts.push(artifact)
    }
    if (artifacts.length === 0) throw new Error(`插件 ${pluginId} 没有任何平台产物`)
    plans.push({
      kind: 'plugin',
      pluginId,
      version,
      channel,
      tag: `plugin-${pluginId}-v${version}`,
      title: `VelarOS ${pluginId} plugin v${version} candidate`,
      artifacts,
    })
  }
  if (plans.length === 0) {
    throw new Error(
      requestedPluginId
        ? `插件 manifest 不包含 ${requestedPluginId}：${manifestPath}`
        : `插件 manifest 为空：${manifestPath}`
    )
  }
  return plans
}

function buildCandidateReleaseManifest(plan) {
  return {
    schemaVersion: CANDIDATE_MANIFEST_SCHEMA_VERSION,
    state: 'candidate',
    kind: plan.kind,
    ...(plan.pluginId ? { pluginId: plan.pluginId } : {}),
    version: plan.version,
    channel: plan.channel,
    artifacts: plan.artifacts.map((artifact) => ({
      kind: artifact.kind,
      ...(artifact.pluginId ? { pluginId: artifact.pluginId } : {}),
      version: artifact.version,
      platform: artifact.platform,
      arch: artifact.arch,
      fileName: artifact.fileName,
      sha256: artifact.sha256,
      sizeBytes: artifact.sizeBytes,
      signatureStatus: artifact.signatureStatus,
      artifactRole: artifact.artifactRole,
      format: artifact.format,
    })),
  }
}

function allowedAttestationStatuses(artifact) {
  switch (artifact.format) {
    case 'dmg':
    case 'zip':
      return new Set(['signed', 'notarized'])
    case 'exe':
      return new Set(['signed'])
    case 'appimage':
      return new Set(['verified'])
    case 'yml':
    case 'blockmap':
      return new Set(['verified'])
    case 'tar.gz':
      return new Set(['signed', 'verified'])
    default:
      return new Set()
  }
}

function applyAttestations(plans, attestations) {
  if (!attestations) return plans
  if (
    attestations.schemaVersion !== 1 ||
    !attestations.artifacts ||
    typeof attestations.artifacts !== 'object'
  ) {
    throw new Error('attestations JSON 必须包含 schemaVersion=1 和 artifacts 对象')
  }

  const artifactByName = new Map(
    plans.flatMap((plan) => plan.artifacts.map((artifact) => [artifact.fileName, artifact]))
  )
  for (const [fileName, attestation] of Object.entries(attestations.artifacts)) {
    const artifact = artifactByName.get(fileName)
    if (!artifact) throw new Error(`attestations 包含当前候选中不存在的资产：${fileName}`)
    if (!attestation || typeof attestation !== 'object') {
      throw new Error(`${fileName} 的 attestation 结构无效`)
    }
    if (attestation.sha256 !== artifact.sha256) {
      throw new Error(`${fileName} 的 attestation sha256 与当前文件不一致`)
    }
    if (!ALLOWED_SIGNATURE_STATUSES.has(attestation.signatureStatus)) {
      throw new Error(`${fileName} 的 signatureStatus 无效`)
    }
    if (!allowedAttestationStatuses(artifact).has(attestation.signatureStatus)) {
      throw new Error(`${fileName} 不能标记为 ${attestation.signatureStatus}`)
    }
    artifact.signatureStatus = attestation.signatureStatus
  }
  return plans
}

function candidateManifestFileName(plan) {
  return plan.kind === 'software'
    ? `candidate-desktop-v${plan.version}${plan.platformKey ? `-${plan.platformKey}` : ''}-${plan.channel}.json`
    : `candidate-plugin-${plan.pluginId}-v${plan.version}-${plan.channel}.json`
}

function allowedCandidateManifestFileNames(plan) {
  if (plan.kind === 'software') {
    return new Set(
      [...ALLOWED_CHANNELS].flatMap((channel) => [
        candidateManifestFileName({ ...plan, platformKey: '', channel }),
        ...[...ALLOWED_SOFTWARE_PLATFORM_KEYS].map((platformKey) =>
          candidateManifestFileName({ ...plan, platformKey, channel })
        ),
      ])
    )
  }
  return new Set(
    [...ALLOWED_CHANNELS].map((channel) => candidateManifestFileName({ ...plan, channel }))
  )
}

function isAllowedIndependentSoftwareAsset(plan, fileName) {
  if (plan.kind !== 'software' || !fileName.includes(plan.version)) return false
  return [...SOFTWARE_INSTALLER_EXTENSIONS.keys()].some((extension) => fileName.endsWith(extension))
}

async function writeCandidateManifest(plan, directory) {
  await mkdir(directory, { recursive: true })
  const path = join(directory, candidateManifestFileName(plan))
  await writeFile(path, `${JSON.stringify(buildCandidateReleaseManifest(plan), null, 2)}\n`)
  return createArtifact({
    path,
    fileName: basename(path),
    platform: 'metadata',
    arch: 'any',
    kind: plan.kind,
    pluginId: plan.pluginId,
    version: plan.version,
    artifactRole: 'candidate-manifest',
    format: 'json',
  })
}

class GitHubReleaseClient {
  constructor({ repository, token, request = fetch }) {
    this.repository = repository
    this.token = token
    this.request = request
  }

  headers(accept = 'application/vnd.github+json') {
    return {
      Accept: accept,
      Authorization: `Bearer ${this.token}`,
      'X-GitHub-Api-Version': API_VERSION,
      'User-Agent': 'velaros-release-candidate-publisher',
    }
  }

  async api(path, init = {}, acceptedStatuses = [200]) {
    const response = await this.request(`https://api.github.com${path}`, {
      ...init,
      headers: { ...this.headers(), ...init.headers },
    })
    if (!acceptedStatuses.includes(response.status)) {
      const detail = (await response.text()).slice(0, 500)
      throw new Error(
        `GitHub API ${init.method ?? 'GET'} ${path} 返回 ${response.status}: ${detail}`
      )
    }
    if (response.status === 204 || response.status === 404) return null
    return response.json()
  }

  async assertPrivateRepository() {
    const repository = await this.api(`/repos/${this.repository}`)
    if (repository.private !== true || repository.visibility !== 'private') {
      throw new Error(`拒绝上传：目标仓库 ${this.repository} 不是 private`)
    }
  }

  async getReleaseByTag(tag) {
    return this.api(
      `/repos/${this.repository}/releases/tags/${encodeURIComponent(tag)}`,
      {},
      [200, 404]
    )
  }

  async createCandidateRelease({ tag, title, sourceRepository, sourceCommit }) {
    return this.api(
      `/repos/${this.repository}/releases`,
      {
        method: 'POST',
        body: JSON.stringify({
          tag_name: tag,
          name: title,
          body: [
            'VelarOS automated prerelease candidate. Uploading it does not publish it on the website.',
            sourceRepository ? `Source repository: ${sourceRepository}` : '',
            sourceCommit ? `Source commit: ${sourceCommit}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
          draft: false,
          prerelease: true,
          make_latest: 'false',
        }),
      },
      [201]
    )
  }

  async listReleaseAssets(releaseId) {
    const assets = []
    for (let page = 1; ; page += 1) {
      const batch = await this.api(
        `/repos/${this.repository}/releases/${releaseId}/assets?per_page=100&page=${page}`
      )
      assets.push(...batch)
      if (batch.length < 100) return assets
    }
  }

  async remoteAssetSha256(asset) {
    const digest = typeof asset.digest === 'string' ? asset.digest : ''
    if (/^sha256:[a-f0-9]{64}$/u.test(digest)) return digest.slice('sha256:'.length)

    const apiResponse = await this.request(
      `https://api.github.com/repos/${this.repository}/releases/assets/${asset.id}`,
      { headers: this.headers('application/octet-stream'), redirect: 'manual' }
    )
    if (apiResponse.status === 200) return sha256OfResponse(apiResponse)
    if (apiResponse.status !== 302) {
      throw new Error(`GitHub 资产 ${asset.name} 下载校验返回 ${apiResponse.status}`)
    }

    const location = apiResponse.headers.get('location')
    if (!location) throw new Error(`GitHub 资产 ${asset.name} 的 302 响应缺少 Location`)
    const destination = new URL(location)
    if (destination.protocol !== 'https:') throw new Error('拒绝通过非 HTTPS 地址校验资产')
    if (!isTrustedGitHubAssetHost(destination.hostname)) {
      throw new Error(`拒绝通过非 GitHub 受信主机校验资产：${destination.hostname}`)
    }
    const assetResponse = await this.request(destination, { redirect: 'follow' })
    if (!assetResponse.ok) {
      throw new Error(`GitHub 资产 ${asset.name} 的签名地址返回 ${assetResponse.status}`)
    }
    return sha256OfResponse(assetResponse)
  }

  async uploadAsset(releaseId, artifact) {
    const url = new URL(
      `https://uploads.github.com/repos/${this.repository}/releases/${releaseId}/assets`
    )
    url.searchParams.set('name', artifact.fileName)
    const response = await this.request(url, {
      method: 'POST',
      headers: {
        ...this.headers('application/vnd.github+json'),
        'Content-Type': 'application/octet-stream',
        'Content-Length': String(artifact.sizeBytes),
      },
      body: createReadStream(artifact.path),
      duplex: 'half',
    })
    if (response.status !== 201) {
      const detail = (await response.text()).slice(0, 500)
      throw new Error(`上传 ${artifact.fileName} 失败：${response.status} ${detail}`)
    }
    return response.json()
  }
}

async function verifyRemoteAsset(client, remoteAsset, localArtifact) {
  if (remoteAsset.size !== localArtifact.sizeBytes) {
    throw new Error(`${localArtifact.fileName} 已存在但大小变化；同版本禁止覆盖，请先提升版本号`)
  }
  const remoteSha256 = await client.remoteAssetSha256(remoteAsset)
  if (remoteSha256 !== localArtifact.sha256) {
    throw new Error(
      `${localArtifact.fileName} 已存在但 sha256 变化；同版本禁止覆盖，请先提升版本号`
    )
  }
}

async function publishPlan({
  plan,
  client,
  manifestDirectory,
  dryRun,
  sourceRepository,
  sourceCommit,
}) {
  const manifestArtifact = await writeCandidateManifest(plan, manifestDirectory)
  const expectedArtifacts = [...plan.artifacts, manifestArtifact]
  let release = await client.getReleaseByTag(plan.tag)

  if (release && (release.draft || !release.prerelease)) {
    throw new Error(`${plan.tag} 不是 published prerelease candidate，拒绝修改`)
  }
  if (!release) {
    if (dryRun) {
      console.log(`[dry-run] would create private prerelease candidate ${plan.tag}`)
      return {
        plan,
        releaseId: null,
        assets: plan.artifacts.map((artifact) => ({ artifact, assetId: null })),
      }
    }
    release = await client.createCandidateRelease({
      tag: plan.tag,
      title: plan.title,
      sourceRepository,
      sourceCommit,
    })
    console.log(`created private prerelease candidate ${plan.tag} (#${release.id})`)
  }

  const remoteAssets = await client.listReleaseAssets(release.id)
  const remoteByName = new Map(remoteAssets.map((asset) => [asset.name, asset]))
  const expectedNames = new Set(expectedArtifacts.map((artifact) => artifact.fileName))
  const allowedChannelManifests = allowedCandidateManifestFileNames(plan)
  const unexpected = remoteAssets.filter(
    (asset) =>
      !expectedNames.has(asset.name) &&
      !allowedChannelManifests.has(asset.name) &&
      !isAllowedIndependentSoftwareAsset(plan, asset.name)
  )
  if (unexpected.length > 0) {
    throw new Error(
      `${plan.tag} 存在当前版本计划之外的资产：${unexpected.map((asset) => asset.name).join(', ')}`
    )
  }

  const remoteManifest = remoteByName.get(manifestArtifact.fileName)
  if (remoteManifest) await verifyRemoteAsset(client, remoteManifest, manifestArtifact)

  for (const artifact of plan.artifacts) {
    const remoteAsset = remoteByName.get(artifact.fileName)
    if (remoteAsset) await verifyRemoteAsset(client, remoteAsset, artifact)
  }

  const publishedAssets = []
  for (const artifact of plan.artifacts) {
    let remoteAsset = remoteByName.get(artifact.fileName)
    const uploaded = !remoteAsset && !dryRun
    if (remoteAsset) {
      console.log(`skip unchanged ${plan.tag}/${artifact.fileName}`)
    } else if (dryRun) {
      console.log(`[dry-run] would upload ${plan.tag}/${artifact.fileName}`)
    } else {
      remoteAsset = await client.uploadAsset(release.id, artifact)
      console.log(`uploaded ${plan.tag}/${artifact.fileName}`)
    }
    publishedAssets.push({
      artifact,
      assetId: remoteAsset ? String(remoteAsset.id) : null,
      uploaded,
    })
  }

  if (remoteManifest) {
    console.log(`skip unchanged ${plan.tag}/${manifestArtifact.fileName}`)
  } else if (dryRun) {
    console.log(`[dry-run] would upload ${plan.tag}/${manifestArtifact.fileName} last`)
  } else {
    await client.uploadAsset(release.id, manifestArtifact)
    console.log(`uploaded ${plan.tag}/${manifestArtifact.fileName} last`)
  }

  return { plan, releaseId: String(release.id), assets: publishedAssets }
}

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

function canonicalJson(value) {
  return JSON.stringify(canonicalize(value))
}

function parseCatalogSigningConfig({ privateKeyBase64 = '', keyId = '' } = {}) {
  const normalizedKey = privateKeyBase64.replace(/\s+/gu, '')
  const normalizedKeyId = keyId.trim()
  if (!normalizedKey && !normalizedKeyId) return null
  if (!normalizedKey || !normalizedKeyId) {
    throw new Error(
      'VELAROS_RELEASE_ATTESTATION_PRIVATE_KEY 与 VELAROS_RELEASE_ATTESTATION_KEY_ID 必须同时配置'
    )
  }
  if (!/^[A-Za-z0-9._-]{1,64}$/u.test(normalizedKeyId)) {
    throw new Error('VELAROS_RELEASE_ATTESTATION_KEY_ID 格式无效')
  }
  if (!/^[A-Za-z0-9+/]+={0,2}$/u.test(normalizedKey)) {
    throw new Error('Release attestation private key 不是有效 base64')
  }

  let privateKey
  try {
    privateKey = createPrivateKey({
      key: Buffer.from(normalizedKey, 'base64'),
      format: 'der',
      type: 'pkcs8',
    })
  } catch {
    throw new Error('Release attestation private key 不是有效 PKCS8 DER')
  }
  if (privateKey.asymmetricKeyType !== 'ed25519') {
    throw new Error('Release attestation private key 必须是 Ed25519')
  }
  return { keyId: normalizedKeyId, privateKey }
}

function assertCatalogCanBeEmitted(artifacts, signingConfig) {
  if (artifacts.some((artifact) => artifact.signatureStatus !== 'unsigned') && !signingConfig) {
    throw new Error('存在 signed/notarized/verified 资产时必须配置 Release catalog Ed25519 key')
  }
}

function signCatalogPayload(payload, signingConfig) {
  const signature = signBytes(null, Buffer.from(canonicalJson(payload)), signingConfig.privateKey)
  return {
    algorithm: 'ed25519',
    keyId: signingConfig.keyId,
    signature: signature.toString('base64url'),
  }
}

function buildCloudImportCatalog(results, sourceCommit, signingOptions = {}) {
  const payload = {
    schemaVersion: CATALOG_SCHEMA_VERSION,
    artifacts: results.flatMap(({ plan, assets }) =>
      assets.map(({ artifact, assetId }) => {
        if (!assetId) throw new Error('无法为未上传的 dry-run 资产生成 Cloud 导入清单')
        return {
          kind: artifact.kind,
          ...(artifact.pluginId ? { pluginId: artifact.pluginId } : {}),
          version: artifact.version,
          channel: plan.channel,
          platform: artifact.platform,
          arch: artifact.arch,
          assetId,
          fileName: artifact.fileName,
          sha256: artifact.sha256,
          sizeBytes: artifact.sizeBytes,
          signatureStatus: artifact.signatureStatus,
          artifactRole: artifact.artifactRole,
          format: artifact.format,
          githubTag: plan.tag,
          ...(sourceCommit ? { sourceCommit } : {}),
        }
      })
    ),
  }
  const signingConfig = parseCatalogSigningConfig(signingOptions)
  assertCatalogCanBeEmitted(payload.artifacts, signingConfig)
  return signingConfig
    ? { ...payload, attestation: signCatalogPayload(payload, signingConfig) }
    : payload
}

async function writeDryRunPlan(plans, catalogPath, sourceCommit) {
  const planPath = catalogPath.replace(/\.json$/u, '.plan.json')
  await mkdir(dirname(planPath), { recursive: true })
  await writeFile(
    planPath,
    `${JSON.stringify(
      {
        dryRun: true,
        sourceCommit: sourceCommit || null,
        releases: plans.map((plan) => buildCandidateReleaseManifest(plan)),
      },
      null,
      2
    )}\n`
  )
  console.log(`[dry-run] local plan written: ${planPath}`)
  return planPath
}

async function maybeIngestCatalog(catalog) {
  const url = process.env.VELAROS_RELEASE_CATALOG_URL ?? ''
  const token = process.env.VELAROS_RELEASE_INGEST_TOKEN ?? ''
  if (!url && !token) {
    console.log('Cloud machine ingest is not configured; import candidate-catalog.json in admin.')
    return false
  }
  if (!url || !token) {
    console.warn('Cloud machine ingest 配置不完整；保留 candidate-catalog.json，改由管理后台导入。')
    return false
  }

  let destination
  try {
    destination = new URL(url)
  } catch {
    console.warn('Cloud machine ingest URL 无效；拒绝发送 token，请在管理后台导入 JSON。')
    return false
  }
  const localDevelopmentHost = new Set(['localhost', '127.0.0.1', '::1']).has(destination.hostname)
  if (
    destination.protocol !== 'https:' &&
    !(destination.protocol === 'http:' && localDevelopmentHost)
  ) {
    console.warn('Cloud machine ingest 只允许 HTTPS（localhost 开发例外）；拒绝发送 token。')
    return false
  }

  try {
    const response = await fetch(destination, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Idempotency-Key': createHash('sha256').update(JSON.stringify(catalog)).digest('hex'),
      },
      body: JSON.stringify(catalog),
    })
    if (!response.ok) {
      console.warn(
        `Cloud candidate ingest 失败：HTTP ${response.status}；请在管理后台导入 candidate-catalog.json。`
      )
      return false
    }
  } catch (error) {
    console.warn(
      `Cloud candidate ingest 失败：${error instanceof Error ? error.message : String(error)}；请在管理后台导入 candidate-catalog.json。`
    )
    return false
  }
  console.log('Cloud candidate catalog ingested; it is still inactive until admin promotion.')
  return true
}

async function resolveGitCommit(sourceCommit) {
  if (sourceCommit) return sourceCommit
  const { execFile } = await import('node:child_process')
  return new Promise((resolveCommit) => {
    execFile('git', ['rev-parse', 'HEAD'], { cwd: repoRoot }, (error, stdout) => {
      resolveCommit(error ? '' : stdout.trim())
    })
  })
}

async function run(options) {
  const packageJson = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8'))
  const desktopVersion = validateVersion(packageJson.version, 'Desktop')
  if (
    process.env.GITHUB_REF_TYPE === 'tag' &&
    process.env.GITHUB_REF_NAME &&
    process.env.GITHUB_REF_NAME !== `v${desktopVersion}`
  ) {
    throw new Error(
      `触发标签 ${process.env.GITHUB_REF_NAME} 与 package.json 版本 v${desktopVersion} 不一致`
    )
  }
  const plans = []
  if (options.kind === 'all' || options.kind === 'software') {
    plans.push(
      await buildSoftwarePlan({
        installersDirectory: options.installersDirectory,
        version: desktopVersion,
        channel: options.channel,
        platformKey: options.platformKey,
      })
    )
  }
  if (options.kind === 'all' || options.kind === 'plugins') {
    plans.push(
      ...(await buildPluginPlans({
        pluginsDirectory: options.pluginsDirectory,
        channel: options.channel,
        pluginId: options.pluginId,
      }))
    )
  }

  if (options.attestationsPath) {
    const attestations = JSON.parse(await readFile(options.attestationsPath, 'utf8'))
    applyAttestations(plans, attestations)
  }

  const catalogSigningOptions = {
    privateKeyBase64: process.env.VELAROS_RELEASE_ATTESTATION_PRIVATE_KEY ?? '',
    keyId: process.env.VELAROS_RELEASE_ATTESTATION_KEY_ID ?? '',
  }
  const signingConfig = parseCatalogSigningConfig(catalogSigningOptions)
  assertCatalogCanBeEmitted(
    plans.flatMap((plan) => plan.artifacts),
    signingConfig
  )

  const sourceCommit = await resolveGitCommit(options.sourceCommit)
  validateSourceCommit(sourceCommit)
  if (options.dryRun) {
    console.log(`dry-run: ${plans.length} candidate release(s), no GitHub access or upload`)
    return { plans, catalogPath: await writeDryRunPlan(plans, options.catalogPath, sourceCommit) }
  }
  if (!options.repository) throw new Error('缺少 VELAROS_RELEASE_REPOSITORY 或 --repository')
  if (!options.token) throw new Error('缺少 secret VELAROS_RELEASE_REPO_TOKEN')

  const client = new GitHubReleaseClient({
    repository: options.repository,
    token: options.token,
  })
  await client.assertPrivateRepository()
  const manifestDirectory = join(dirname(options.catalogPath), 'release-manifests')
  const results = []
  for (const plan of plans) {
    results.push(
      await publishPlan({
        plan,
        client,
        manifestDirectory,
        dryRun: false,
        sourceRepository: options.sourceRepository,
        sourceCommit,
      })
    )
  }

  const catalog = buildCloudImportCatalog(results, sourceCommit, catalogSigningOptions)
  await mkdir(dirname(options.catalogPath), { recursive: true })
  await writeFile(options.catalogPath, `${JSON.stringify(catalog, null, 2)}\n`)
  console.log(`Cloud candidate import catalog written: ${options.catalogPath}`)
  await maybeIngestCatalog(catalog)
  return { plans, catalog, catalogPath: options.catalogPath }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const options = parseArguments(process.argv.slice(2))
    if (options.help) printHelp()
    else await run(options)
  } catch (error) {
    console.error(`✗ ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}

export {
  allowedCandidateManifestFileNames,
  applyAttestations,
  buildCandidateReleaseManifest,
  buildCloudImportCatalog,
  buildPluginPlans,
  buildSoftwarePlan,
  canonicalJson,
  GitHubReleaseClient,
  isTrustedGitHubAssetHost,
  parseArguments,
  publishPlan,
  run,
  validateSourceCommit,
  versionedFileName,
}
