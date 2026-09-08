#!/usr/bin/env node
// 用途：把已构建的软件安装包和插件归档幂等上传为私有 GitHub prerelease 候选，并生成 Cloud 导入清单。
import { createHash, createPrivateKey, sign as signBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { getResourcePluginCatalog } from '../build/resourcePluginCatalog.mjs'
import { resolveGeneratedPath } from '../generatedPaths.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const DEFAULT_INSTALLERS_DIRECTORY = resolveGeneratedPath(
  repoRoot,
  'releaseCandidates',
  'installers'
)
const DEFAULT_PLUGINS_DIRECTORY = resolveGeneratedPath(repoRoot, 'releaseCandidates', 'plugins')
const DEFAULT_CATALOG_PATH = resolveGeneratedPath(
  repoRoot,
  'releaseMetadata',
  'candidate-catalog.json'
)
const DEFAULT_RELEASE_NOTES_PATH = join(repoRoot, 'resources/release-notes', 'desktop.json')
const API_VERSION = '2022-11-28'
const CANDIDATE_MANIFEST_SCHEMA_VERSION = 1
const CATALOG_SCHEMA_VERSION = 2
const STAGED_MANIFEST_SCHEMA_VERSION = 1
const ALLOWED_CHANNELS = new Set(['stable', 'beta', 'canary'])
const ALLOWED_KINDS = new Set(['all', 'software', 'plugins'])
const ALLOWED_SIGNATURE_STATUSES = new Set(['unsigned', 'signed', 'notarized', 'verified'])
const PLATFORM_KEY_PATTERN = /^(darwin|win32|linux)-(arm64|x64)$/u
const NATIVE_PLATFORM_KEYS = ['darwin-arm64', 'win32-x64', 'linux-x64']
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
    dryRun: false,
    replaceExisting: false,
    finalizeStaged: false,
    stagePlatform: '',
    pluginIds: [],
    requiredStagedPlatforms: [],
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
    if (argument === '--replace-existing') {
      options.replaceExisting = true
      continue
    }
    if (argument === '--finalize-staged') {
      options.finalizeStaged = true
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
      case '--stage-platform':
        options.stagePlatform = value
        break
      case '--plugin-id':
        options.pluginIds.push(value)
        break
      case '--require-staged-platform':
        options.requiredStagedPlatforms.push(value)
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
  for (const platformKey of options.requiredStagedPlatforms) {
    if (!PLATFORM_KEY_PATTERN.test(platformKey)) {
      throw new Error(`--require-staged-platform 平台标识无效：${platformKey}`)
    }
  }
  if (options.stagePlatform && !PLATFORM_KEY_PATTERN.test(options.stagePlatform)) {
    throw new Error(`--stage-platform 平台标识无效：${options.stagePlatform}`)
  }
  if (options.stagePlatform && options.finalizeStaged) {
    throw new Error('--stage-platform 与 --finalize-staged 不能同时使用')
  }
  if (options.stagePlatform && options.requiredStagedPlatforms.length > 0) {
    throw new Error('--stage-platform 不能同时读取其他 staged 平台')
  }
  if (options.finalizeStaged && options.dryRun) {
    throw new Error('--finalize-staged 需要读取远端 staged 资产，不能与 --dry-run 同时使用')
  }
  for (const pluginId of options.pluginIds) {
    if (!/^[a-z0-9][a-z0-9_-]*$/u.test(pluginId)) {
      throw new Error(`--plugin-id 无效：${pluginId}`)
    }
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
  bun run scripts:run release:candidates --dry-run [选项]
  bun run scripts:run release:candidates [选项]

选项：
  --dry-run                 只生成本地计划，不访问或修改 GitHub
  --repository OWNER/REPO  公开发行仓库（也可用 VELAROS_RELEASE_REPOSITORY）
  --installers-dir PATH    三个平台安装包目录
  --plugins-dir PATH       合并后的 artifacts/plugins 目录
  --catalog PATH           Cloud 候选导入 JSON 输出路径
  --attestations PATH      签名/公证验证步骤生成的 JSON；默认所有可执行产物为 unsigned
  --channel CHANNEL        stable / beta / canary，默认 stable
  --kind KIND              all / software / plugins，默认 all
  --replace-existing       显式替换同版本 Desktop 资产；默认仍禁止覆盖，且不支持插件
  --stage-platform PLATFORM-ARCH
                           只上传当前原生平台资产和 staged 清单，不生成完整候选
  --finalize-staged        不读取本地产物；未指定必需平台时合并已就绪的平台
  --plugin-id ID           staged 汇总时只处理指定插件；可重复指定
  --require-staged-platform PLATFORM-ARCH
                           合并并校验已由目标平台上传的 staged 资产；可重复指定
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
    if (fileName.endsWith('.dmg.blockmap') || fileName.includes('mac') || fileName.includes('.zip'))
      platform = 'darwin'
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

function softwareArtifactRoleKey({ platform, arch, artifactRole, format, fileName }) {
  const baseKey = `${platform}-${arch}-${artifactRole}-${format}`
  // electron-builder emits one blockmap per update payload. macOS therefore
  // legitimately has both ZIP and DMG blockmaps in the same version.
  return artifactRole === 'update-metadata' && format === 'blockmap'
    ? `${baseKey}-${fileName}`
    : baseKey
}

function isSoftwareDistributionAsset(filePath, installersDirectory) {
  const pathSegments = relative(installersDirectory, filePath).split(sep)
  if (pathSegments.slice(0, -1).some((segment) => segment.endsWith('-unpacked'))) return false
  if (basename(filePath).includes('.__uninstaller.')) return false

  const extension = extname(filePath)
  if (!SOFTWARE_INSTALLER_EXTENSIONS.has(extension)) return false
  return extension !== '.yml' || basename(filePath).startsWith('latest')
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

function readLocalizedReleaseNoteField(value, label, { allowEmpty = false } = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`${label} 必须同时包含 zh / en`)
  }
  const normalized = {}
  for (const locale of ['zh', 'en']) {
    const items = value[locale]
    if (Array.isArray(items)) {
      if ((!allowEmpty && items.length === 0) || items.length > 12) {
        throw new Error(`${label}.${locale} 条目数量无效`)
      }
      normalized[locale] = items.map((item) => {
        if (typeof item !== 'string' || !item.trim() || item.trim().length > 320) {
          throw new Error(`${label}.${locale} 包含无效文本`)
        }
        return item.trim()
      })
      continue
    }
    if (typeof items !== 'string' || !items.trim() || items.trim().length > 160) {
      throw new Error(`${label}.${locale} 包含无效文本`)
    }
    normalized[locale] = items.trim()
  }
  return normalized
}

function validateDesktopReleaseNote(value, expectedVersion) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error(`Desktop v${expectedVersion} 缺少更新说明`)
  }
  const version = validateVersion(value.version, 'Desktop 更新说明')
  if (version !== expectedVersion) {
    throw new Error(`Desktop 更新说明版本 ${version} 与 ${expectedVersion} 不一致`)
  }
  if (typeof value.releasedAt !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value.releasedAt)) {
    throw new Error(`Desktop v${version} releasedAt 必须是 YYYY-MM-DD`)
  }
  const note = {
    version,
    releasedAt: value.releasedAt,
    title: readLocalizedReleaseNoteField(value.title, `Desktop v${version} title`),
    added: readLocalizedReleaseNoteField(value.added, `Desktop v${version} added`, {
      allowEmpty: true,
    }),
    fixed: readLocalizedReleaseNoteField(value.fixed, `Desktop v${version} fixed`, {
      allowEmpty: true,
    }),
  }
  if (note.added.zh.length + note.fixed.zh.length === 0) {
    throw new Error(`Desktop v${version} 至少需要一条新增或修复说明`)
  }
  if (
    note.added.zh.length !== note.added.en.length ||
    note.fixed.zh.length !== note.fixed.en.length
  ) {
    throw new Error(`Desktop v${version} 中英文新增/修复条目数量必须一致`)
  }
  return note
}

async function loadDesktopReleaseNote(version, notesPath = DEFAULT_RELEASE_NOTES_PATH) {
  const document = JSON.parse(await readFile(notesPath, 'utf8'))
  if (document?.schemaVersion !== 1 || !Array.isArray(document.releases)) {
    throw new Error(`Desktop 更新说明文件结构无效：${notesPath}`)
  }
  const matches = document.releases.filter((release) => release?.version === version)
  if (matches.length !== 1) {
    throw new Error(`Desktop v${version} 必须且只能有一份更新说明`)
  }
  return validateDesktopReleaseNote(matches[0], version)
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

async function buildSoftwarePlan({ installersDirectory, version, channel }) {
  if (channel !== 'stable' && channel !== 'canary') {
    throw new Error('Desktop 发布通道只支持 stable / canary')
  }
  if (!(await pathExists(installersDirectory))) {
    throw new Error(`软件安装包目录不存在：${installersDirectory}`)
  }

  const files = (await collectFiles(installersDirectory)).filter((path) =>
    isSoftwareDistributionAsset(path, installersDirectory)
  )
  if (files.length === 0) {
    throw new Error(
      `没有找到 .dmg / .zip / .exe / .AppImage / .yml / .blockmap：${installersDirectory}`
    )
  }

  const artifacts = []
  const platformRoleKeys = new Set()
  for (const path of files) {
    const { platform, arch } = inferInstallerPlatform(path, installersDirectory)
    const rule = softwareArtifactRule(path)
    const fileName = versionedFileName(basename(path), version)
    const platformRoleKey = softwareArtifactRoleKey({ ...rule, platform, arch, fileName })
    if (platformRoleKeys.has(platformRoleKey)) {
      throw new Error(`同一软件版本只能有一个 ${platformRoleKey} 资产`)
    }
    platformRoleKeys.add(platformRoleKey)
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

  return {
    kind: 'software',
    version,
    channel,
    tag: `desktop-v${version}`,
    title: `VelarOS Desktop v${version} candidate`,
    artifacts: artifacts.sort((left, right) => left.fileName.localeCompare(right.fileName)),
  }
}

async function buildPluginPlans({ pluginsDirectory, channel }) {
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
  if (plans.length === 0) throw new Error(`插件 manifest 为空：${manifestPath}`)
  return plans
}

async function buildStagedOnlyPlans({ kind, desktopVersion, channel, pluginIds = [] }) {
  const plans = []
  if (kind === 'all' || kind === 'software') {
    plans.push({
      kind: 'software',
      version: desktopVersion,
      channel,
      tag: `desktop-v${desktopVersion}`,
      title: `VelarOS Desktop v${desktopVersion} candidate`,
      artifacts: [],
    })
  }

  if (kind === 'all' || kind === 'plugins') {
    const pluginCatalog = await getResourcePluginCatalog()
    const requestedIds = new Set(pluginIds)
    const selectedPlugins =
      requestedIds.size === 0
        ? pluginCatalog
        : pluginCatalog.filter((plugin) => requestedIds.has(plugin.id))
    const missingIds = [...requestedIds].filter(
      (pluginId) => !selectedPlugins.some((plugin) => plugin.id === pluginId)
    )
    if (missingIds.length > 0) {
      throw new Error(`未知资源插件：${missingIds.join(', ')}`)
    }
    for (const plugin of selectedPlugins) {
      plans.push({
        kind: 'plugin',
        pluginId: plugin.id,
        version: plugin.version,
        channel,
        tag: `plugin-${plugin.id}-v${plugin.version}`,
        title: `VelarOS ${plugin.id} plugin v${plugin.version} candidate`,
        artifacts: [],
      })
    }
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
    ...(plan.releaseNote ? { releaseNotes: [plan.releaseNote] } : {}),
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

function stagedManifestFileName(plan, platformKey) {
  return plan.kind === 'software'
    ? `staged-desktop-v${plan.version}-${platformKey}.json`
    : `staged-plugin-${plan.pluginId}-v${plan.version}-${platformKey}.json`
}

function isStagedManifestFileNameForPlan(plan, fileName) {
  const prefix =
    plan.kind === 'software'
      ? `staged-desktop-v${plan.version}-`
      : `staged-plugin-${plan.pluginId}-v${plan.version}-`
  if (!fileName.startsWith(prefix) || !fileName.endsWith('.json')) return false
  return PLATFORM_KEY_PATTERN.test(fileName.slice(prefix.length, -'.json'.length))
}

function isCandidateManifestFileNameForPlan(plan, fileName) {
  const prefix =
    plan.kind === 'software'
      ? `candidate-desktop-v${plan.version}-`
      : `candidate-plugin-${plan.pluginId}-v${plan.version}-`
  return fileName.startsWith(prefix) && fileName.endsWith('.json')
}

function catalogManifestFileName(plan) {
  return plan.kind === 'software'
    ? `catalog-desktop-v${plan.version}-${plan.channel}.json`
    : `catalog-plugin-${plan.pluginId}-v${plan.version}-${plan.channel}.json`
}

function isCatalogManifestFileNameForPlan(plan, fileName) {
  const prefix =
    plan.kind === 'software'
      ? `catalog-desktop-v${plan.version}-`
      : `catalog-plugin-${plan.pluginId}-v${plan.version}-`
  return fileName.startsWith(prefix) && fileName.endsWith('.json')
}

function stagedArtifactRecord(artifact) {
  return {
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
  }
}

function buildStagedReleaseManifest(plan, platformKey, sourceCommit) {
  const { platform, arch } = splitPlatformKey(platformKey)
  const artifacts = plan.artifacts.filter(
    (artifact) => artifact.platform === platform && artifact.arch === arch
  )
  if (artifacts.length === 0) {
    throw new Error(`${plan.tag} 没有 ${platformKey} staged 资产`)
  }
  if (artifacts.length !== plan.artifacts.length) {
    throw new Error(`${plan.tag} staged 上传只能包含单个平台：${platformKey}`)
  }
  validateSourceCommit(sourceCommit)
  if (!sourceCommit) throw new Error(`${plan.tag} staged 上传必须绑定 source commit`)
  return {
    schemaVersion: STAGED_MANIFEST_SCHEMA_VERSION,
    state: 'staged',
    kind: plan.kind,
    ...(plan.pluginId ? { pluginId: plan.pluginId } : {}),
    version: plan.version,
    channel: plan.channel,
    platform,
    arch,
    sourceCommit,
    ...(plan.releaseNote ? { releaseNotes: [plan.releaseNote] } : {}),
    artifacts: artifacts.map(stagedArtifactRecord),
  }
}

function artifactFromStagedRecord(record, plan, platformKey) {
  const { platform, arch } = splitPlatformKey(platformKey)
  if (!record || typeof record !== 'object') throw new Error('staged 资产结构无效')
  if (record.kind !== plan.kind || record.version !== plan.version) {
    throw new Error(`${plan.tag}/${platformKey} staged 资产种类或版本不匹配`)
  }
  if ((record.pluginId ?? null) !== (plan.pluginId ?? null)) {
    throw new Error(`${plan.tag}/${platformKey} staged 插件 id 不匹配`)
  }
  if (record.platform !== platform || record.arch !== arch) {
    throw new Error(`${plan.tag}/${platformKey} staged 资产平台不匹配`)
  }
  if (typeof record.fileName !== 'string' || basename(record.fileName) !== record.fileName) {
    throw new Error(`${plan.tag}/${platformKey} staged 资产文件名无效`)
  }
  if (!/^[a-f0-9]{64}$/u.test(record.sha256)) {
    throw new Error(`${plan.tag}/${record.fileName} staged sha256 无效`)
  }
  if (!Number.isSafeInteger(record.sizeBytes) || record.sizeBytes < 0) {
    throw new Error(`${plan.tag}/${record.fileName} staged 文件大小无效`)
  }
  if (!ALLOWED_SIGNATURE_STATUSES.has(record.signatureStatus)) {
    throw new Error(`${plan.tag}/${record.fileName} staged signatureStatus 无效`)
  }
  if (
    typeof record.artifactRole !== 'string' ||
    !record.artifactRole ||
    typeof record.format !== 'string' ||
    !record.format
  ) {
    throw new Error(`${plan.tag}/${record.fileName} staged 资产角色或格式无效`)
  }
  const artifact = {
    path: null,
    fileName: record.fileName,
    platform,
    arch,
    kind: plan.kind,
    ...(plan.pluginId ? { pluginId: plan.pluginId } : {}),
    version: plan.version,
    artifactRole: record.artifactRole,
    format: record.format,
    sha256: record.sha256,
    sizeBytes: record.sizeBytes,
    signatureStatus: record.signatureStatus,
    staged: true,
  }
  if (
    artifact.signatureStatus !== 'unsigned' &&
    !allowedAttestationStatuses(artifact).has(artifact.signatureStatus)
  ) {
    throw new Error(
      `${plan.tag}/${record.fileName} staged 资产不能标记为 ${artifact.signatureStatus}`
    )
  }
  return artifact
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
    ? `candidate-desktop-v${plan.version}-${plan.channel}.json`
    : `candidate-plugin-${plan.pluginId}-v${plan.version}-${plan.channel}.json`
}

function allowedCandidateManifestFileNames(plan) {
  if (plan.kind === 'software') return new Set([candidateManifestFileName(plan)])
  return new Set(
    [...ALLOWED_CHANNELS].map((channel) => candidateManifestFileName({ ...plan, channel }))
  )
}

function assertSoftwareChannelCompatible(plan, remoteAssets) {
  if (plan.kind !== 'software') return
  const expectedManifest = candidateManifestFileName(plan)
  const conflictingManifest = remoteAssets.find(
    (asset) =>
      asset.name !== expectedManifest && isCandidateManifestFileNameForPlan(plan, asset.name)
  )
  if (conflictingManifest) {
    throw new Error(
      `${plan.tag} 已固定为其他 Desktop 更新通道（${conflictingManifest.name}）；请提升版本后按目标通道重新构建`
    )
  }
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

async function writeStagedManifest(plan, platformKey, sourceCommit, directory) {
  await mkdir(directory, { recursive: true })
  const path = join(directory, stagedManifestFileName(plan, platformKey))
  await writeFile(
    path,
    `${JSON.stringify(buildStagedReleaseManifest(plan, platformKey, sourceCommit), null, 2)}\n`
  )
  return createArtifact({
    path,
    fileName: basename(path),
    platform: 'metadata',
    arch: 'any',
    kind: plan.kind,
    pluginId: plan.pluginId,
    version: plan.version,
    artifactRole: 'staged-manifest',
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

  async assertPublicRepository() {
    const repository = await this.api(`/repos/${this.repository}`)
    if (repository.private !== false || repository.visibility !== 'public') {
      throw new Error(`拒绝上传：目标仓库 ${this.repository} 不是 public`)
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

  async downloadAssetBytes(asset) {
    const apiResponse = await this.request(
      `https://api.github.com/repos/${this.repository}/releases/assets/${asset.id}`,
      { headers: this.headers('application/octet-stream'), redirect: 'manual' }
    )
    if (apiResponse.status === 200) return Buffer.from(await apiResponse.arrayBuffer())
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
    return Buffer.from(await assetResponse.arrayBuffer())
  }

  async remoteAssetSha256(asset) {
    const digest = typeof asset.digest === 'string' ? asset.digest : ''
    if (/^sha256:[a-f0-9]{64}$/u.test(digest)) return digest.slice('sha256:'.length)
    return createHash('sha256')
      .update(await this.downloadAssetBytes(asset))
      .digest('hex')
  }

  async readJsonAsset(asset) {
    try {
      return JSON.parse((await this.downloadAssetBytes(asset)).toString('utf8'))
    } catch {
      throw new Error(`GitHub 资产 ${asset.name} 不是有效 JSON`)
    }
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

  async deleteAsset(assetId) {
    await this.api(
      `/repos/${this.repository}/releases/assets/${encodeURIComponent(String(assetId))}`,
      { method: 'DELETE' },
      [204]
    )
  }
}

async function remoteAssetMatches(client, remoteAsset, localArtifact) {
  if (remoteAsset.size !== localArtifact.sizeBytes) return false
  return (await client.remoteAssetSha256(remoteAsset)) === localArtifact.sha256
}

async function verifyRemoteAsset(client, remoteAsset, localArtifact) {
  if (!(await remoteAssetMatches(client, remoteAsset, localArtifact))) {
    throw new Error(
      `${localArtifact.fileName} 已存在但内容变化；同版本禁止覆盖，请先提升版本号，或显式使用 --replace-existing`
    )
  }
}

async function reconcileRemoteAsset({ client, remoteByName, artifact, replaceExisting }) {
  const existing = remoteByName.get(artifact.fileName)
  if (!existing) return null
  if (await remoteAssetMatches(client, existing, artifact)) return existing
  if (!replaceExisting) await verifyRemoteAsset(client, existing, artifact)
  await client.deleteAsset(existing.id)
  remoteByName.delete(artifact.fileName)
  console.log(`replace ${artifact.fileName}: deleted remote asset #${String(existing.id)}`)
  return null
}

async function deleteCandidateManifestsForReplacement({ client, plan, remoteByName }) {
  for (const [fileName, asset] of [...remoteByName]) {
    if (!isCandidateManifestFileNameForPlan(plan, fileName)) continue
    await client.deleteAsset(asset.id)
    remoteByName.delete(fileName)
    console.log(`replace ${plan.tag}: removed stale completion manifest ${fileName}`)
  }
}

async function stagePlan({
  plan,
  platformKey,
  client,
  manifestDirectory,
  sourceRepository,
  sourceCommit,
  replaceExisting = false,
}) {
  const manifestArtifact = await writeStagedManifest(
    plan,
    platformKey,
    sourceCommit,
    manifestDirectory
  )
  let release = await client.getReleaseByTag(plan.tag)
  if (release && (release.draft || !release.prerelease)) {
    throw new Error(`${plan.tag} 不是 published prerelease candidate，拒绝修改`)
  }
  if (!release) {
    release = await client.createCandidateRelease({
      tag: plan.tag,
      title: plan.title,
      sourceRepository,
      sourceCommit,
    })
    console.log(`created public prerelease candidate ${plan.tag} (#${release.id})`)
  }

  const remoteAssets = await client.listReleaseAssets(release.id)
  assertSoftwareChannelCompatible(plan, remoteAssets)
  const remoteByName = new Map(remoteAssets.map((asset) => [asset.name, asset]))
  if (replaceExisting) {
    await deleteCandidateManifestsForReplacement({ client, plan, remoteByName })
  }
  for (const artifact of [...plan.artifacts, manifestArtifact]) {
    await reconcileRemoteAsset({ client, remoteByName, artifact, replaceExisting })
  }

  for (const artifact of plan.artifacts) {
    if (remoteByName.has(artifact.fileName)) {
      console.log(`skip unchanged ${plan.tag}/${artifact.fileName}`)
      continue
    }
    await client.uploadAsset(release.id, artifact)
    console.log(`staged ${plan.tag}/${artifact.fileName}`)
  }
  if (remoteByName.has(manifestArtifact.fileName)) {
    console.log(`skip unchanged ${plan.tag}/${manifestArtifact.fileName}`)
  } else {
    await client.uploadAsset(release.id, manifestArtifact)
    console.log(`staged ${plan.tag}/${manifestArtifact.fileName} last`)
  }
  return { plan, releaseId: String(release.id), manifestArtifact }
}

function validateStagedManifest(manifest, plan, platformKey, sourceCommit) {
  const { platform, arch } = splitPlatformKey(platformKey)
  if (
    manifest?.schemaVersion !== STAGED_MANIFEST_SCHEMA_VERSION ||
    manifest?.state !== 'staged' ||
    manifest?.kind !== plan.kind ||
    manifest?.version !== plan.version ||
    (manifest?.channel !== undefined && manifest.channel !== plan.channel) ||
    (manifest?.pluginId ?? null) !== (plan.pluginId ?? null) ||
    manifest?.platform !== platform ||
    manifest?.arch !== arch ||
    !Array.isArray(manifest?.artifacts) ||
    manifest.artifacts.length === 0
  ) {
    throw new Error(`${plan.tag}/${platformKey} staged manifest 结构或版本不匹配`)
  }
  if (manifest.sourceCommit !== sourceCommit) {
    throw new Error(
      `${plan.tag}/${platformKey} staged source commit ${String(manifest.sourceCommit)} 与当前 ${sourceCommit} 不一致；请提升版本后重新构建`
    )
  }
  if (
    plan.releaseNote &&
    canonicalJson(manifest.releaseNotes ?? null) !== canonicalJson([plan.releaseNote])
  ) {
    throw new Error(`${plan.tag}/${platformKey} staged 更新说明与当前源码不一致`)
  }
  return manifest.artifacts.map((record) => artifactFromStagedRecord(record, plan, platformKey))
}

async function loadStagedArtifacts({ plan, platformKey, client, sourceCommit, required = true }) {
  const release = await client.getReleaseByTag(plan.tag)
  if (!release) {
    if (!required) return null
    throw new Error(`${plan.tag} 缺少本机 ${platformKey} staged Release`)
  }
  if (release.draft || !release.prerelease) {
    throw new Error(`${plan.tag} 不是 published prerelease candidate，拒绝读取 staged 资产`)
  }
  const remoteAssets = await client.listReleaseAssets(release.id)
  assertSoftwareChannelCompatible(plan, remoteAssets)
  const remoteByName = new Map(remoteAssets.map((asset) => [asset.name, asset]))
  const manifestName = stagedManifestFileName(plan, platformKey)
  const remoteManifest = remoteByName.get(manifestName)
  if (!remoteManifest) {
    if (!required) return null
    throw new Error(`${plan.tag} 缺少本机 staged 清单 ${manifestName}`)
  }
  const artifacts = validateStagedManifest(
    await client.readJsonAsset(remoteManifest),
    plan,
    platformKey,
    sourceCommit
  )
  for (const artifact of artifacts) {
    const remoteAsset = remoteByName.get(artifact.fileName)
    if (!remoteAsset) throw new Error(`${plan.tag} 缺少 staged 资产 ${artifact.fileName}`)
    await verifyRemoteAsset(client, remoteAsset, artifact)
  }
  return artifacts
}

function mergeStagedArtifacts(plan, stagedArtifacts) {
  const byFileName = new Map(plan.artifacts.map((artifact) => [artifact.fileName, artifact]))
  const byRole = new Map(
    plan.artifacts.map((artifact) => [softwareArtifactRoleKey(artifact), artifact])
  )
  for (const artifact of stagedArtifacts) {
    if (byFileName.has(artifact.fileName)) {
      throw new Error(`${plan.tag} staged 资产文件名与远端构建冲突：${artifact.fileName}`)
    }
    const roleKey = softwareArtifactRoleKey(artifact)
    if (byRole.has(roleKey)) throw new Error(`${plan.tag} staged 资产角色重复：${roleKey}`)
    byFileName.set(artifact.fileName, artifact)
    byRole.set(roleKey, artifact)
  }
  plan.artifacts = [...byFileName.values()].sort((left, right) =>
    left.fileName.localeCompare(right.fileName)
  )
  return plan
}

async function hydratePlanFromStagedPlatforms({ plan, platformKeys, client, sourceCommit }) {
  for (const platformKey of platformKeys) {
    const stagedArtifacts = await loadStagedArtifacts({
      plan,
      platformKey,
      client,
      sourceCommit,
      required: true,
    })
    if (plan.kind === 'plugin') {
      for (const artifact of stagedArtifacts) {
        if (artifact.format !== 'tar.gz') {
          throw new Error(`${plan.tag}/${artifact.fileName} 插件候选必须使用 tar.gz 格式`)
        }
        // loadStagedArtifacts has matched the staged manifest to the immutable
        // GitHub asset and verified its bytes against the recorded SHA-256.
        artifact.signatureStatus = 'verified'
      }
    }
    mergeStagedArtifacts(plan, stagedArtifacts)
  }
  return plan
}

async function hydratePlanFromAvailableStagedPlatforms({ plan, client, sourceCommit }) {
  const available = []
  for (const platformKey of NATIVE_PLATFORM_KEYS) {
    const stagedArtifacts = await loadStagedArtifacts({
      plan,
      platformKey,
      client,
      sourceCommit,
      required: false,
    })
    if (!stagedArtifacts) continue
    available.push(platformKey)
    if (plan.kind === 'plugin') {
      for (const artifact of stagedArtifacts) {
        if (artifact.format !== 'tar.gz') {
          throw new Error(`${plan.tag}/${artifact.fileName} 插件候选必须使用 tar.gz 格式`)
        }
        artifact.signatureStatus = 'verified'
      }
    }
    mergeStagedArtifacts(plan, stagedArtifacts)
  }
  if (available.length === 0) throw new Error(`${plan.tag} 没有任何已就绪的平台 staged 清单`)
  return available
}

async function publishPlan({
  plan,
  client,
  manifestDirectory,
  dryRun,
  sourceRepository,
  sourceCommit,
  replaceExisting = false,
  refreshCandidateManifest = false,
  deferCompletionManifest = false,
}) {
  const manifestArtifact = await writeCandidateManifest(plan, manifestDirectory)
  const expectedArtifacts = [...plan.artifacts, manifestArtifact]
  let release = await client.getReleaseByTag(plan.tag)

  if (release && (release.draft || !release.prerelease)) {
    throw new Error(`${plan.tag} 不是 published prerelease candidate，拒绝修改`)
  }
  if (!release) {
    if (dryRun) {
      console.log(`[dry-run] would create public prerelease candidate ${plan.tag}`)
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
    console.log(`created public prerelease candidate ${plan.tag} (#${release.id})`)
  }

  const remoteAssets = await client.listReleaseAssets(release.id)
  assertSoftwareChannelCompatible(plan, remoteAssets)
  const remoteByName = new Map(remoteAssets.map((asset) => [asset.name, asset]))
  const expectedNames = new Set(expectedArtifacts.map((artifact) => artifact.fileName))
  const allowedChannelManifests = allowedCandidateManifestFileNames(plan)
  const unexpected = remoteAssets.filter(
    (asset) =>
      !expectedNames.has(asset.name) &&
      !allowedChannelManifests.has(asset.name) &&
      !isStagedManifestFileNameForPlan(plan, asset.name) &&
      !isCatalogManifestFileNameForPlan(plan, asset.name) &&
      !(replaceExisting && isCandidateManifestFileNameForPlan(plan, asset.name))
  )
  if (unexpected.length > 0) {
    throw new Error(
      `${plan.tag} 存在当前版本计划之外的资产：${unexpected.map((asset) => asset.name).join(', ')}`
    )
  }

  if (replaceExisting) {
    await deleteCandidateManifestsForReplacement({ client, plan, remoteByName })
  }

  const existingManifest = remoteByName.get(manifestArtifact.fileName)
  if (
    refreshCandidateManifest &&
    existingManifest &&
    !(await remoteAssetMatches(client, existingManifest, manifestArtifact))
  ) {
    await client.deleteAsset(existingManifest.id)
    remoteByName.delete(manifestArtifact.fileName)
    console.log(
      `refresh ${plan.tag}: removed stale completion manifest ${manifestArtifact.fileName}`
    )
  }

  let remoteManifest = await reconcileRemoteAsset({
    client,
    remoteByName,
    artifact: manifestArtifact,
    replaceExisting,
  })

  for (const artifact of plan.artifacts) {
    await reconcileRemoteAsset({ client, remoteByName, artifact, replaceExisting })
  }

  const publishedAssets = []
  for (const artifact of plan.artifacts) {
    let remoteAsset = remoteByName.get(artifact.fileName)
    const uploaded = !remoteAsset && !dryRun
    if (remoteAsset) {
      console.log(`skip unchanged ${plan.tag}/${artifact.fileName}`)
    } else if (artifact.staged) {
      throw new Error(`${plan.tag} staged 资产在最终发布前消失：${artifact.fileName}`)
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

  if (deferCompletionManifest) {
    console.log(`deferred ${plan.tag}/${manifestArtifact.fileName} until catalog publication`)
  } else if (remoteManifest) {
    console.log(`skip unchanged ${plan.tag}/${manifestArtifact.fileName}`)
  } else if (dryRun) {
    console.log(`[dry-run] would upload ${plan.tag}/${manifestArtifact.fileName} last`)
  } else {
    remoteManifest = await client.uploadAsset(release.id, manifestArtifact)
    console.log(`uploaded ${plan.tag}/${manifestArtifact.fileName} last`)
  }

  return {
    plan,
    releaseId: String(release.id),
    assets: publishedAssets,
    completion: { artifact: manifestArtifact, remoteAsset: remoteManifest },
  }
}

async function publishCompletionManifest({ result, client }) {
  const { artifact, remoteAsset } = result.completion ?? {}
  if (!artifact) throw new Error(`${result.plan.tag} 缺少 completion manifest`)
  if (remoteAsset) {
    console.log(`skip unchanged ${result.plan.tag}/${artifact.fileName}`)
    return remoteAsset
  }
  const release = await client.getReleaseByTag(result.plan.tag)
  if (!release || release.draft || !release.prerelease) {
    throw new Error(`${result.plan.tag} 不是 published prerelease candidate，拒绝完成发布`)
  }
  const remoteByName = new Map(
    (await client.listReleaseAssets(release.id)).map((asset) => [asset.name, asset])
  )
  const existing = remoteByName.get(artifact.fileName)
  if (existing) {
    await verifyRemoteAsset(client, existing, artifact)
    console.log(`skip unchanged ${result.plan.tag}/${artifact.fileName}`)
    return existing
  }
  const uploaded = await client.uploadAsset(release.id, artifact)
  console.log(`uploaded ${result.plan.tag}/${artifact.fileName} as completion receipt last`)
  return uploaded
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

function buildCloudImportCatalog(
  results,
  sourceCommit,
  signingOptions = {},
  { replaceExisting = false } = {}
) {
  const releaseNotes = []
  const releaseNoteVersions = new Set()
  for (const { plan } of results) {
    if (!plan.releaseNote || releaseNoteVersions.has(plan.releaseNote.version)) continue
    releaseNoteVersions.add(plan.releaseNote.version)
    releaseNotes.push(plan.releaseNote)
  }
  const payload = {
    schemaVersion: CATALOG_SCHEMA_VERSION,
    ...(replaceExisting ? { replaceExisting: true } : {}),
    ...(releaseNotes.length > 0 ? { releaseNotes } : {}),
    artifacts: results.flatMap(({ plan, assets }) =>
      assets.map(({ artifact, assetId }) => {
        if (!assetId) throw new Error('无法为未上传的 dry-run 资产生成 Cloud 导入清单')
        return {
          kind: artifact.kind,
          ...(artifact.kind === 'software' ? { softwareProduct: 'desktop' } : {}),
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

async function publishCloudImportCatalog({
  result,
  client,
  manifestDirectory,
  sourceCommit,
  signingOptions,
  replaceExisting = false,
  refreshExisting = false,
}) {
  const catalog = buildCloudImportCatalog([result], sourceCommit, signingOptions, {
    replaceExisting,
  })
  const path = join(manifestDirectory, catalogManifestFileName(result.plan))
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, `${JSON.stringify(catalog, null, 2)}\n`)
  const artifact = await createArtifact({
    path,
    fileName: basename(path),
    platform: 'metadata',
    arch: 'any',
    kind: result.plan.kind,
    pluginId: result.plan.pluginId,
    version: result.plan.version,
    artifactRole: 'catalog',
    format: 'json',
  })
  const release = await client.getReleaseByTag(result.plan.tag)
  if (!release || release.draft || !release.prerelease) {
    throw new Error(
      `${result.plan.tag} 不是 published prerelease candidate，拒绝上传 Cloud catalog`
    )
  }
  const remoteByName = new Map(
    (await client.listReleaseAssets(release.id)).map((asset) => [asset.name, asset])
  )
  let existing = remoteByName.get(artifact.fileName)
  if (refreshExisting && existing && !(await remoteAssetMatches(client, existing, artifact))) {
    await client.deleteAsset(existing.id)
    remoteByName.delete(artifact.fileName)
    existing = null
    console.log(`refresh ${result.plan.tag}: removed stale catalog ${artifact.fileName}`)
  }
  existing = await reconcileRemoteAsset({
    client,
    remoteByName,
    artifact,
    replaceExisting,
  })
  if (existing) {
    console.log(`skip unchanged ${result.plan.tag}/${artifact.fileName}`)
  } else {
    await client.uploadAsset(release.id, artifact)
    console.log(`uploaded ${result.plan.tag}/${artifact.fileName} before completion receipt`)
  }
  return catalog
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
  const plans = options.finalizeStaged
    ? await buildStagedOnlyPlans({
        kind: options.kind,
        desktopVersion,
        channel: options.channel,
        pluginIds: options.pluginIds,
      })
    : []
  if (!options.finalizeStaged && (options.kind === 'all' || options.kind === 'software')) {
    plans.push(
      await buildSoftwarePlan({
        installersDirectory: options.installersDirectory,
        version: desktopVersion,
        channel: options.channel,
      })
    )
  }
  if (!options.finalizeStaged && (options.kind === 'all' || options.kind === 'plugins')) {
    plans.push(
      ...(await buildPluginPlans({
        pluginsDirectory: options.pluginsDirectory,
        channel: options.channel,
      }))
    )
  }
  if (options.replaceExisting && plans.some((plan) => plan.kind !== 'software')) {
    throw new Error('--replace-existing 只允许用于 --kind software，插件版本仍保持不可变')
  }
  for (const plan of plans) {
    if (plan.kind === 'software') {
      plan.releaseNote = await loadDesktopReleaseNote(plan.version)
    }
  }

  const attestations = options.attestationsPath
    ? JSON.parse(await readFile(options.attestationsPath, 'utf8'))
    : null
  if (attestations && !options.finalizeStaged) {
    applyAttestations(plans, attestations)
  }

  const catalogSigningOptions = {
    privateKeyBase64: process.env.VELAROS_RELEASE_ATTESTATION_PRIVATE_KEY ?? '',
    keyId: process.env.VELAROS_RELEASE_ATTESTATION_KEY_ID ?? '',
  }

  const sourceCommit = await resolveGitCommit(options.sourceCommit)
  validateSourceCommit(sourceCommit)
  if (options.dryRun) {
    const signingConfig = parseCatalogSigningConfig(catalogSigningOptions)
    assertCatalogCanBeEmitted(
      plans.flatMap((plan) => plan.artifacts),
      signingConfig
    )
    console.log(`dry-run: ${plans.length} candidate release(s), no GitHub access or upload`)
    return { plans, catalogPath: await writeDryRunPlan(plans, options.catalogPath, sourceCommit) }
  }
  if (!options.repository) throw new Error('缺少 VELAROS_RELEASE_REPOSITORY 或 --repository')
  if (!options.token) throw new Error('缺少 secret VELAROS_RELEASE_REPO_TOKEN')

  const client = new GitHubReleaseClient({
    repository: options.repository,
    token: options.token,
  })
  await client.assertPublicRepository()
  const manifestDirectory = join(dirname(options.catalogPath), 'release-manifests')
  if (options.stagePlatform) {
    if (!sourceCommit) throw new Error('--stage-platform 必须提供 --source-commit 或 GITHUB_SHA')
    const stagedResults = []
    for (const plan of plans) {
      stagedResults.push(
        await stagePlan({
          plan,
          platformKey: options.stagePlatform,
          client,
          manifestDirectory,
          sourceRepository: options.sourceRepository,
          sourceCommit,
          replaceExisting: options.replaceExisting,
        })
      )
    }
    return { plans, stagedResults }
  }
  for (const plan of plans) {
    if (options.requiredStagedPlatforms.length > 0) {
      await hydratePlanFromStagedPlatforms({
        plan,
        platformKeys: options.requiredStagedPlatforms,
        client,
        sourceCommit,
      })
    } else {
      await hydratePlanFromAvailableStagedPlatforms({ plan, client, sourceCommit })
    }
  }
  if (attestations && options.finalizeStaged) applyAttestations(plans, attestations)
  const signingConfig = parseCatalogSigningConfig(catalogSigningOptions)
  assertCatalogCanBeEmitted(
    plans.flatMap((plan) => plan.artifacts),
    signingConfig
  )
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
        replaceExisting: options.replaceExisting,
        refreshCandidateManifest: options.finalizeStaged,
        deferCompletionManifest: true,
      })
    )
  }

  for (const result of results) {
    await publishCloudImportCatalog({
      result,
      client,
      manifestDirectory,
      sourceCommit,
      signingOptions: catalogSigningOptions,
      replaceExisting: options.replaceExisting,
      refreshExisting: options.finalizeStaged,
    })
    await publishCompletionManifest({ result, client })
  }

  const catalog = buildCloudImportCatalog(results, sourceCommit, catalogSigningOptions, {
    replaceExisting: options.replaceExisting,
  })
  await mkdir(dirname(options.catalogPath), { recursive: true })
  await writeFile(options.catalogPath, `${JSON.stringify(catalog, null, 2)}\n`)
  console.log(`Cloud candidate import catalog written: ${options.catalogPath}`)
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
  buildStagedReleaseManifest,
  buildStagedOnlyPlans,
  canonicalJson,
  GitHubReleaseClient,
  hydratePlanFromStagedPlatforms,
  hydratePlanFromAvailableStagedPlatforms,
  isTrustedGitHubAssetHost,
  loadStagedArtifacts,
  loadDesktopReleaseNote,
  parseArguments,
  publishCloudImportCatalog,
  publishCompletionManifest,
  publishPlan,
  run,
  stagedManifestFileName,
  stagePlan,
  validateSourceCommit,
  versionedFileName,
}
