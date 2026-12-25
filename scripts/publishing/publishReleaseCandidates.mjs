#!/usr/bin/env node
// 用途：把已构建的软件安装包幂等上传为私有 GitHub prerelease 候选，并生成 Cloud 导入清单。
import { createHash, createPrivateKey, sign as signBytes } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { appendFile, mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { basename, dirname, extname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { releaseFiles, updatePayload } from '../build/desktopProfile.mjs'
import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { canonicalJson } from './canonicalJson.mjs'
import {
  desktopEditions,
  desktopPlatformFiles,
  nativePlatformKeys as NATIVE_PLATFORM_KEYS,
  physicalDesktopArtifacts,
  productRecords,
  softwareArtifactRules,
  softwareArtifactRule,
  macReleaseStatus,
} from './desktopReleaseLayout.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const DEFAULT_INSTALLERS_DIRECTORY = resolveGeneratedPath(
  repoRoot,
  'releaseCandidates',
  'installers'
)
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
const ALLOWED_CHANNELS = new Set(['stable', 'canary'])
const ALLOWED_SIGNATURE_STATUSES = new Set(['unsigned', 'signed', 'notarized', 'verified'])
const PLATFORM_KEY_PATTERN = /^(darwin|win32|linux)-(arm64|x64)$/u
function parseArguments(argv) {
  const options = {
    repository: process.env.VELAROS_RELEASE_REPOSITORY ?? '',
    token: process.env.VELAROS_RELEASE_REPO_TOKEN ?? '',
    sourceCommit: '',
    sourceRepository: '',
    installersDirectory: DEFAULT_INSTALLERS_DIRECTORY,
    catalogPath: DEFAULT_CATALOG_PATH,
    attestationsPath: '',
    channel: 'stable',
    dryRun: false,
    replaceExisting: false,
    finalizeStaged: false,
    stagePlatform: '',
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
      case '--catalog':
        options.catalogPath = resolve(value)
        break
      case '--attestations':
        options.attestationsPath = resolve(value)
        break
      case '--channel':
        options.channel = value
        break
      case '--check-staged-platform':
        options.checkStagedPlatform = value
        break
      case '--stage-platform':
        options.stagePlatform = value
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
  for (const platformKey of options.requiredStagedPlatforms) {
    if (!NATIVE_PLATFORM_KEYS.includes(platformKey)) {
      throw new Error(`--require-staged-platform 平台标识无效：${platformKey}`)
    }
  }
  if (
    options.checkStagedPlatform &&
    (!NATIVE_PLATFORM_KEYS.includes(options.checkStagedPlatform) ||
      options.stagePlatform ||
      options.requiredStagedPlatforms.length ||
      options.finalizeStaged ||
      options.dryRun ||
      options.replaceExisting)
  ) {
    throw new Error('--check-staged-platform 只校验指定原生平台的现有回执')
  }
  if (options.stagePlatform && !NATIVE_PLATFORM_KEYS.includes(options.stagePlatform)) {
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
  --catalog PATH           Cloud 候选导入 JSON 输出路径
  --attestations PATH      签名/公证验证步骤生成的 JSON；默认所有可执行产物为 unsigned
  --channel CHANNEL        stable / canary，默认 stable
  --replace-existing       显式替换同版本 Desktop 资产；默认仍禁止覆盖
  --check-staged-platform PLATFORM-ARCH
                           核验现有回执和远端文件；Actions 输出 ready
  --stage-platform PLATFORM-ARCH
                           只上传当前原生平台资产和 staged 清单，不生成完整候选
  --finalize-staged        不读取本地产物；未指定必需平台时合并已就绪的平台
  --require-staged-platform PLATFORM-ARCH
                           合并并校验已由目标平台上传的 staged 资产；可重复指定
  --source-commit SHA      源提交
  --source-repository REPO 源代码仓库
`)
}

async function pathExists(path) {
  return stat(path).then(
    () => true,
    () => false
  )
}

async function fileDigests(path, includeSha512) {
  const sha256 = createHash('sha256')
  const sha512 = includeSha512 ? createHash('sha512') : null
  for await (const chunk of createReadStream(path)) {
    sha256.update(chunk)
    sha512?.update(chunk)
  }
  return { sha256: sha256.digest('hex'), ...(sha512 && { sha512: sha512.digest('base64') }) }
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

  const rule = softwareArtifactRules.get(extname(filePath))
  if (!rule) throw new Error(`无法从文件名判断安装包平台：${filePath}`)
  let platform = rule.platform
  if (!platform) {
    const fileName = basename(filePath).toLowerCase()
    if (
      fileName.endsWith('.dmg.blockmap') ||
      fileName.includes('mac') ||
      (fileName.includes('.zip') && !fileName.includes('-win-'))
    )
      platform = 'darwin'
    else if (fileName.includes('linux')) platform = 'linux'
    else platform = 'win32'
  }
  const defaultArch = platform === 'darwin' ? 'arm64' : 'x64'
  return { platform, arch: defaultArch }
}

function versionedFileName(fileName, version) {
  if (fileName.includes(version)) return fileName
  const extension = extname(fileName)
  const stem = fileName.slice(0, -extension.length)
  return `${stem}-${version}${extension}`
}

function softwareArtifactRoleKey({
  platform,
  arch,
  artifactRole,
  format,
  fileName,
  softwareProducts,
}) {
  const baseKey = `${softwareProducts?.join('+') ?? 'desktop'}-${platform}-${arch}-${artifactRole}-${format}`
  if (artifactRole === 'update-package' && fileName.startsWith('VelarOS-Core-'))
    return `${baseKey}-core`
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
  if (!softwareArtifactRules.has(extension)) return false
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
  version,
  artifactRole,
  format,
  includeSha512 = false,
}) {
  const [{ size }, digests] = await Promise.all([stat(path), fileDigests(path, includeSha512)])
  return {
    path,
    fileName,
    platform,
    arch,
    kind,
    version,
    artifactRole,
    format,
    ...digests,
    sizeBytes: size,
    signatureStatus: 'unsigned',
  }
}

// 按构建清单选取版本化文件，未命名的 latest 与旧版本可共存在输出目录。
async function profiledFiles(root, { version, profile, mode, paired, platformKey }) {
  const files = []
  const top = await readdir(root, { withFileTypes: true })
  const directories = [
    root,
    ...top
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('velaros-installer-'))
      .map((entry) => join(root, entry.name)),
  ]
  for (const directory of directories) {
    const names = new Set(
      (await readdir(directory, { withFileTypes: true }))
        .filter((entry) => entry.isFile())
        .map((entry) => entry.name)
    )
    for (const key of platformKey ? [platformKey] : NATIVE_PLATFORM_KEYS) {
      const { platform, arch } = splitPlatformKey(key)
      const productsByFile = paired ? desktopPlatformFiles(platform, arch, version) : null
      const expected = productsByFile
        ? [...productsByFile.keys()]
        : releaseFiles(platform, arch, version, profile, mode)
      if (!expected.some((name) => names.has(name))) continue
      if (directory !== root && basename(directory) !== `velaros-installer-${key}`)
        throw new Error(`候选目录与原生平台不符：${directory}`)
      const missing = expected.filter((name) => !names.has(name))
      if (missing.length)
        throw new Error(
          `${key} ${paired ? 'Lite / Pro' : profile} 缺少发布文件：${missing.join(', ')}`
        )
      for (const name of expected)
        files.push({
          path: join(directory, name),
          platform,
          arch,
          softwareProducts: productsByFile?.get(name),
        })
    }
  }
  return files
}

async function buildSoftwarePlan({
  installersDirectory,
  version,
  channel,
  profile,
  mode = updatePayload(),
  paired = false,
  platformKey,
}) {
  if (!ALLOWED_CHANNELS.has(channel)) {
    throw new Error('Desktop 发布通道只支持 stable / canary')
  }
  if (!(await pathExists(installersDirectory))) {
    throw new Error(`软件安装包目录不存在：${installersDirectory}`)
  }

  const files =
    paired || profile
      ? await profiledFiles(installersDirectory, { version, profile, mode, paired, platformKey })
      : (await collectFiles(installersDirectory))
          .filter((path) => isSoftwareDistributionAsset(path, installersDirectory))
          .map((path) => ({ path, ...inferInstallerPlatform(path, installersDirectory) }))
  if (files.length === 0) {
    throw new Error(
      `没有找到 .dmg / .zip / .exe / .AppImage / .yml / .blockmap：${installersDirectory}`
    )
  }

  const artifacts = []
  const platformRoleKeys = new Set()
  for (const { path, platform, arch, softwareProducts } of files) {
    const rule = softwareArtifactRule(path)
    const fileName = versionedFileName(basename(path), version)
    const platformRoleKey = softwareArtifactRoleKey({
      ...rule,
      platform,
      arch,
      fileName,
      softwareProducts,
    })
    if (platformRoleKeys.has(platformRoleKey)) {
      throw new Error(`同一软件版本只能有一个 ${platformRoleKey} 资产`)
    }
    platformRoleKeys.add(platformRoleKey)
    const artifact = await createArtifact({
      path,
      fileName,
      platform,
      arch,
      kind: 'software',
      version,
      artifactRole: rule.artifactRole,
      format: rule.format,
      includeSha512: paired && rule.artifactRole !== 'update-metadata',
    })
    if (paired) {
      if (!artifact.sizeBytes) throw new Error(`发布文件为空：${fileName}`)
      artifact.softwareProducts = softwareProducts
    }
    artifacts.push(artifact)
  }

  if (paired) {
    const { validateDesktopUpdateMetadata } = await import('./desktopUpdateMetadata.mjs')
    await validateDesktopUpdateMetadata(artifacts, version)
  }
  return {
    kind: 'software',
    ...(paired && { paired }),
    ...(profile ? { profile } : {}),
    version,
    channel,
    tag: `desktop-v${version}`,
    title: `VelarOS v${version} candidate`,
    artifacts: artifacts.sort((left, right) => left.fileName.localeCompare(right.fileName)),
  }
}

function buildStagedOnlyPlan({ desktopVersion, channel, profile, paired = false }) {
  return {
    kind: 'software',
    ...(profile ? { profile } : {}),
    ...(paired && { paired }),
    version: desktopVersion,
    channel,
    tag: `desktop-v${desktopVersion}`,
    title: `VelarOS v${desktopVersion} candidate`,
    artifacts: [],
  }
}

function planReleaseNotes(plan) {
  if (!plan.releaseNote) return []
  return plan.paired
    ? desktopEditions.map(({ softwareProduct }) => ({ ...plan.releaseNote, softwareProduct }))
    : [plan.releaseNote]
}

function manifestRecords(artifacts) {
  return artifacts.flatMap((artifact) => productRecords(artifact, stagedArtifactRecord(artifact)))
}

function buildCandidateReleaseManifest(plan) {
  return {
    schemaVersion: CANDIDATE_MANIFEST_SCHEMA_VERSION,
    state: 'candidate',
    kind: plan.kind,
    version: plan.version,
    channel: plan.channel,
    ...(plan.releaseNote ? { releaseNotes: planReleaseNotes(plan) } : {}),
    artifacts: manifestRecords(plan.artifacts),
  }
}

function stagedManifestFileName(plan, platformKey) {
  return `staged-${plan.tag}-${plan.channel}-${platformKey}.json`
}

function isStagedManifestFileNameForPlan(plan, fileName) {
  const prefix = `staged-${plan.tag}-${plan.channel}-`
  if (!fileName.startsWith(prefix) || !fileName.endsWith('.json')) return false
  return PLATFORM_KEY_PATTERN.test(fileName.slice(prefix.length, -'.json'.length))
}

function isCandidateManifestFileNameForPlan(plan, fileName) {
  const prefix = `candidate-desktop-v${plan.version}-`
  return fileName.startsWith(prefix) && fileName.endsWith('.json')
}

function catalogManifestFileName(plan) {
  return `catalog-desktop-v${plan.version}-${plan.channel}.json`
}

function isCatalogManifestFileNameForPlan(plan, fileName) {
  const prefix = `catalog-desktop-v${plan.version}-`
  return fileName.startsWith(prefix) && fileName.endsWith('.json')
}

function stagedArtifactRecord(artifact) {
  return {
    kind: artifact.kind,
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

function requireMacAttestations(plan) {
  if (!plan.paired) return
  for (const artifact of plan.artifacts) {
    if (
      artifact.platform === 'darwin' &&
      artifact.signatureStatus !== macReleaseStatus(artifact.format)
    ) {
      throw new Error(`${artifact.fileName} 缺少真实 macOS 校验 attestation`)
    }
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
    ...(plan.profile ? { profile: plan.profile } : {}),
    kind: plan.kind,
    version: plan.version,
    channel: plan.channel,
    platform,
    arch,
    sourceCommit,
    ...(plan.releaseNote ? { releaseNotes: planReleaseNotes(plan) } : {}),
    artifacts: manifestRecords(artifacts),
  }
}

function artifactFromStagedRecord(record, plan, platformKey) {
  const { platform, arch } = splitPlatformKey(platformKey)
  if (!record || typeof record !== 'object') throw new Error('staged 资产结构无效')
  if (record.kind !== plan.kind || record.version !== plan.version) {
    throw new Error(`${plan.tag}/${platformKey} staged 资产种类或版本不匹配`)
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
  if (!Number.isSafeInteger(record.sizeBytes) || record.sizeBytes < (plan.paired ? 1 : 0)) {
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
  return `candidate-desktop-v${plan.version}-${plan.channel}.json`
}

function allowedCandidateManifestFileNames(plan) {
  return new Set([candidateManifestFileName(plan)])
}

function assertSoftwareChannelCompatible(plan, remoteAssets) {
  const expectedManifest = candidateManifestFileName(plan)
  const stagePrefix = `staged-${plan.tag}-`
  const conflictingManifest = remoteAssets.find(
    (asset) =>
      (asset.name !== expectedManifest && isCandidateManifestFileNameForPlan(plan, asset.name)) ||
      (asset.name.startsWith(stagePrefix) && !isStagedManifestFileNameForPlan(plan, asset.name))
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
    version: plan.version,
    artifactRole: 'staged-manifest',
    format: 'json',
  })
}

class GitHubReleaseClient {
  constructor({ repository, token, channel = 'stable', request = fetch }) {
    this.repository = repository
    this.token = token
    this.draft = channel === 'canary'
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
      throw Object.assign(
        new Error(`GitHub API ${init.method ?? 'GET'} ${path} 返回 ${response.status}: ${detail}`),
        { status: response.status }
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
    const release = await this.api(
      `/repos/${this.repository}/releases/tags/${encodeURIComponent(tag)}`,
      {},
      [200, 404]
    )
    if (release || !this.draft) return release
    for (let page = 1; ; page += 1) {
      const releases = await this.api(
        `/repos/${this.repository}/releases?per_page=100&page=${page}`
      )
      const draft = releases.find(
        (entry) =>
          entry.tag_name === tag ||
          (entry.draft && entry.body?.split('\n').includes(`VelarOS-Preview-Tag: ${tag}`))
      )
      if (draft || releases.length < 100) return draft ?? null
    }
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
            this.draft ? `VelarOS-Preview-Tag: ${tag}` : '',
            sourceRepository ? `Source repository: ${sourceRepository}` : '',
            sourceCommit ? `Source commit: ${sourceCommit}` : '',
          ]
            .filter(Boolean)
            .join('\n'),
          draft: this.draft,
          prerelease: true,
          make_latest: 'false',
        }),
      },
      [201]
    ).catch(async (error) => {
      if (error.status !== 422) throw error
      // 多个平台同时首次上传时可能抢先创建同一个候选；只复用已发布的 prerelease。
      const existing = await this.getReleaseByTag(tag)
      if (!existing || existing.draft !== this.draft || !existing.prerelease) throw error
      return existing
    })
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
  requireMacAttestations(plan)
  const manifestArtifact = await writeStagedManifest(
    plan,
    platformKey,
    sourceCommit,
    manifestDirectory
  )
  let release = await client.getReleaseByTag(plan.tag)
  if (release && (Boolean(release.draft) !== (plan.channel === 'canary') || !release.prerelease)) {
    throw new Error(`${plan.tag} 与通道要求的 GitHub 候选状态不符，拒绝修改`)
  }
  if (!release) {
    release = await client.createCandidateRelease({
      tag: plan.tag,
      title: plan.title,
      sourceRepository,
      sourceCommit,
    })
    console.log(`created prerelease candidate ${plan.tag} (#${release.id})`)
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
    manifest?.channel !== plan.channel ||
    manifest?.platform !== platform ||
    manifest?.arch !== arch ||
    (plan.paired && (manifest.profile !== undefined || manifest.softwareProduct !== undefined)) ||
    !Array.isArray(manifest?.artifacts) ||
    manifest.artifacts.length === 0
  ) {
    throw new Error(`${plan.tag}/${platformKey} staged manifest 结构或版本不匹配`)
  }
  if (plan.profile) {
    const names = manifest.artifacts.map(({ fileName }) => fileName).sort()
    const expected = releaseFiles(platform, arch, plan.version, plan.profile).sort()
    if (manifest.profile !== plan.profile || canonicalJson(names) !== canonicalJson(expected)) {
      throw new Error(`${plan.tag}/${platformKey} staged profile 与 ${plan.profile} 发布选择不一致`)
    }
  }
  if (manifest.sourceCommit !== sourceCommit) {
    throw new Error(
      `${plan.tag}/${platformKey} staged source commit ${String(manifest.sourceCommit)} 与当前 ${sourceCommit} 不一致；请提升版本后重新构建`
    )
  }
  if (
    plan.releaseNote &&
    canonicalJson(manifest.releaseNotes ?? null) !== canonicalJson(planReleaseNotes(plan))
  ) {
    throw new Error(`${plan.tag}/${platformKey} staged 更新说明与当前源码不一致`)
  }
  const rows = manifest.artifacts.map((record) => ({
    ...artifactFromStagedRecord(record, plan, platformKey),
    ...(plan.paired && { softwareProduct: record.softwareProduct }),
  }))
  if (!plan.paired) return rows
  const artifacts = physicalDesktopArtifacts(rows, platform, arch, plan.version)
  requireMacAttestations({ ...plan, artifacts })
  return artifacts
}

async function loadStagedArtifacts({ plan, platformKey, client, sourceCommit, required = true }) {
  const release = await client.getReleaseByTag(plan.tag)
  if (!release) {
    if (!required) return null
    throw new Error(`${plan.tag} 缺少本机 ${platformKey} staged Release`)
  }
  if (Boolean(release.draft) !== (plan.channel === 'canary') || !release.prerelease) {
    throw new Error(`${plan.tag} 与通道要求的 GitHub 候选状态不符，拒绝读取 staged 资产`)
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
    mergeStagedArtifacts(plan, stagedArtifacts)
  }
  if (available.length === 0) throw new Error(`${plan.tag} 没有任何已就绪的平台 staged 清单`)
  return available
}

async function publishPlan({
  plan,
  client,
  manifestDirectory,
  sourceRepository,
  sourceCommit,
  replaceExisting = false,
  refreshCandidateManifest = false,
  deferCompletionManifest = false,
}) {
  requireMacAttestations(plan)
  const manifestArtifact = await writeCandidateManifest(plan, manifestDirectory)
  const expectedArtifacts = [...plan.artifacts, manifestArtifact]
  let release = await client.getReleaseByTag(plan.tag)

  if (release && (Boolean(release.draft) !== (plan.channel === 'canary') || !release.prerelease)) {
    throw new Error(`${plan.tag} 与通道要求的 GitHub 候选状态不符，拒绝修改`)
  }
  if (!release) {
    release = await client.createCandidateRelease({
      tag: plan.tag,
      title: plan.title,
      sourceRepository,
      sourceCommit,
    })
    console.log(`created prerelease candidate ${plan.tag} (#${release.id})`)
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
    const uploaded = !remoteAsset
    if (remoteAsset) {
      console.log(`skip unchanged ${plan.tag}/${artifact.fileName}`)
    } else if (artifact.staged) {
      throw new Error(`${plan.tag} staged 资产在最终发布前消失：${artifact.fileName}`)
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
  if (
    !release ||
    Boolean(release.draft) !== (result.plan.channel === 'canary') ||
    !release.prerelease
  ) {
    throw new Error(`${result.plan.tag} 与通道要求的 GitHub 候选状态不符，拒绝完成发布`)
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
  const notesByProductVersion = new Map()
  for (const { plan } of results) {
    for (const note of planReleaseNotes(plan))
      notesByProductVersion.set(`${note.softwareProduct ?? 'desktop'}:${note.version}`, note)
  }
  const releaseNotes = [...notesByProductVersion.values()]
  const payload = {
    schemaVersion: CATALOG_SCHEMA_VERSION,
    ...(replaceExisting ? { replaceExisting: true } : {}),
    ...(releaseNotes.length > 0 ? { releaseNotes } : {}),
    artifacts: results.flatMap(({ plan, assets }) =>
      assets.flatMap(({ artifact, assetId }) => {
        if (!assetId) throw new Error('无法为未上传的 dry-run 资产生成 Cloud 导入清单')
        return productRecords(artifact, {
          kind: artifact.kind,
          softwareProduct: 'desktop',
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
        })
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
    version: result.plan.version,
    artifactRole: 'catalog',
    format: 'json',
  })
  const release = await client.getReleaseByTag(result.plan.tag)
  if (
    !release ||
    Boolean(release.draft) !== (result.plan.channel === 'canary') ||
    !release.prerelease
  ) {
    throw new Error(`${result.plan.tag} 与通道要求的 GitHub 候选状态不符，拒绝上传 Cloud catalog`)
  }
  const remoteByName = new Map(
    (await client.listReleaseAssets(release.id)).map((asset) => [asset.name, asset])
  )
  let existing = remoteByName.get(artifact.fileName)
  const refreshCatalog =
    refreshExisting && existing && !(await remoteAssetMatches(client, existing, artifact))
  if ((!existing || refreshCatalog) && result.completion?.remoteAsset) {
    await client.deleteAsset(result.completion.remoteAsset.id)
    result.completion.remoteAsset = null
  }
  if (refreshCatalog) {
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

async function run(options, { client = new GitHubReleaseClient(options), signingOptions } = {}) {
  const packageJson = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8'))
  const desktopVersion = validateVersion(packageJson.version, 'Desktop')
  const plan =
    options.finalizeStaged || options.checkStagedPlatform
      ? buildStagedOnlyPlan({ desktopVersion, channel: options.channel, paired: true })
      : await buildSoftwarePlan({
          installersDirectory: options.installersDirectory,
          paired: true,
          platformKey: options.stagePlatform,
          version: desktopVersion,
          channel: options.channel,
        })
  plan.releaseNote = await loadDesktopReleaseNote(plan.version)
  const plans = [plan]

  const attestations = options.attestationsPath
    ? JSON.parse(await readFile(options.attestationsPath, 'utf8'))
    : null
  if (attestations && !options.finalizeStaged) {
    applyAttestations(plans, attestations)
  }

  const catalogSigningOptions = signingOptions ?? {
    privateKeyBase64: process.env.VELAROS_RELEASE_ATTESTATION_PRIVATE_KEY ?? '',
    keyId: process.env.VELAROS_RELEASE_ATTESTATION_KEY_ID ?? '',
  }

  const sourceCommit = await resolveGitCommit(options.sourceCommit)
  validateSourceCommit(sourceCommit)
  if (options.dryRun) {
    requireMacAttestations(plan)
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

  await client.assertPublicRepository()
  if (options.checkStagedPlatform) {
    const ready = Boolean(
      await loadStagedArtifacts({
        plan,
        client,
        sourceCommit,
        platformKey: options.checkStagedPlatform,
        required: false,
      })
    )
    return { ready }
  }
  const context = {
    plan,
    client,
    sourceCommit,
    sourceRepository: options.sourceRepository,
    manifestDirectory: join(dirname(options.catalogPath), 'release-manifests'),
    replaceExisting: options.replaceExisting,
  }
  if (options.stagePlatform) {
    if (!sourceCommit) throw new Error('--stage-platform 必须提供 --source-commit')
    const staged = await stagePlan({ ...context, platformKey: options.stagePlatform })
    return { plans, stagedResults: [staged] }
  }
  if (options.finalizeStaged) {
    const available = await hydratePlanFromAvailableStagedPlatforms({ plan, client, sourceCommit })
    for (const key of options.requiredStagedPlatforms) {
      if (!available.includes(key))
        throw new Error(`${plan.tag} 缺少必需平台 ${key} 的 staged 清单`)
    }
  } else if (options.requiredStagedPlatforms.length) {
    await hydratePlanFromStagedPlatforms({
      plan,
      platformKeys: options.requiredStagedPlatforms,
      client,
      sourceCommit,
    })
  }
  if (attestations && options.finalizeStaged) applyAttestations(plans, attestations)
  const signingConfig = parseCatalogSigningConfig(catalogSigningOptions)
  assertCatalogCanBeEmitted(
    plans.flatMap((plan) => plan.artifacts),
    signingConfig
  )
  if (!signingConfig) throw new Error('双规格候选汇总必须配置 Release catalog Ed25519 key')
  const result = await publishPlan({
    ...context,
    refreshCandidateManifest: options.finalizeStaged,
    deferCompletionManifest: true,
  })
  const catalog = await publishCloudImportCatalog({
    ...context,
    result,
    signingOptions: catalogSigningOptions,
    refreshExisting: options.finalizeStaged,
  })
  await publishCompletionManifest({ result, client })
  await mkdir(dirname(options.catalogPath), { recursive: true })
  await writeFile(options.catalogPath, `${JSON.stringify(catalog, null, 2)}\n`)
  console.log(`Cloud candidate import catalog written: ${options.catalogPath}`)
  return { plans, catalog, catalogPath: options.catalogPath }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  try {
    const options = parseArguments(process.argv.slice(2))
    if (options.help) printHelp()
    else {
      const result = await run(options)
      if (options.checkStagedPlatform) {
        console.log(`ready=${result.ready}`)
        if (process.env.GITHUB_OUTPUT)
          await appendFile(process.env.GITHUB_OUTPUT, `ready=${result.ready}\n`)
      }
    }
  } catch (error) {
    console.error(`✗ ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  }
}

export {
  applyAttestations,
  buildCloudImportCatalog,
  buildSoftwarePlan,
  buildStagedOnlyPlan,
  buildStagedReleaseManifest,
  stagedManifestFileName,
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
  stagePlan,
  validateSourceCommit,
}
