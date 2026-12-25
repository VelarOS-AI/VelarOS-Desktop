#!/usr/bin/env node
// 用途：对 electron-builder 生成的当前版本 DMG 补齐签名、公证、装订和更新元数据后做最终验证。
import { createHash, randomUUID } from 'node:crypto'
import { execFile } from 'node:child_process'
import { createReadStream } from 'node:fs'
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

import { desktopProfile, nativeArtifacts, releaseMetadataName } from './desktopProfile.mjs'
import { resolveGeneratedPath } from '../generatedPaths.mjs'

const execFileAsync = promisify(execFile)
const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const developerIdIdentity = 'Developer ID Application: zhenglian zhang (BQLV66VD9C)'
const developerTeamId = 'BQLV66VD9C'
const defaultNotaryProfile = 'velaros-notary'

function resolveBuilderDependency(packageName) {
  const rootRequire = createRequire(join(repoRoot, 'package.json'))
  const electronBuilderRequire = createRequire(rootRequire.resolve('electron-builder/package.json'))
  const appBuilderRequire = createRequire(
    electronBuilderRequire.resolve('app-builder-lib/package.json')
  )
  return appBuilderRequire(packageName)
}

const { notarize: notarizeWithElectron } = resolveBuilderDependency('@electron/notarize')
const { buildBlockMap } = resolveBuilderDependency(
  'app-builder-lib/out/targets/blockmap/blockmap.js'
)
const { JSON_SCHEMA, dump: serializeYaml, load: parseYaml } = resolveBuilderDependency('js-yaml')

function readCredential(environment, name) {
  const value = environment[name]?.trim()
  return value || undefined
}

function resolveNotarizationCredentials(environment = process.env) {
  const appleId = readCredential(environment, 'APPLE_ID')
  const appleIdPassword = readCredential(environment, 'APPLE_APP_SPECIFIC_PASSWORD')
  const teamId = readCredential(environment, 'APPLE_TEAM_ID')
  if (appleId || appleIdPassword || teamId) {
    if (!appleId || !appleIdPassword || !teamId) {
      throw new Error('Apple ID 公证凭据不完整')
    }
    return { tool: 'notarytool', appleId, appleIdPassword, teamId }
  }

  const appleApiKey = readCredential(environment, 'APPLE_API_KEY')
  const appleApiKeyId = readCredential(environment, 'APPLE_API_KEY_ID')
  const appleApiIssuer = readCredential(environment, 'APPLE_API_ISSUER')
  if (appleApiKey || appleApiKeyId || appleApiIssuer) {
    if (!appleApiKey || !appleApiKeyId || !appleApiIssuer) {
      throw new Error('App Store Connect API 公证凭据不完整')
    }
    return { tool: 'notarytool', appleApiKey, appleApiKeyId, appleApiIssuer }
  }

  const keychainProfile =
    readCredential(environment, 'APPLE_KEYCHAIN_PROFILE') ?? defaultNotaryProfile
  const keychain = readCredential(environment, 'APPLE_KEYCHAIN')
  const credentials = { tool: 'notarytool', keychainProfile }
  if (keychain) credentials.keychain = keychain
  return credentials
}

async function executeCommand(executable, args) {
  try {
    const result = await execFileAsync(executable, args, {
      cwd: repoRoot,
      env: process.env,
      maxBuffer: 10 * 1024 * 1024,
    })
    return `${result.stdout ?? ''}${result.stderr ?? ''}`.trim()
  } catch (error) {
    const detail = `${error?.stdout ?? ''}${error?.stderr ?? ''}${error?.message ?? ''}`.trim()
    throw new Error(`${executable} ${args.join(' ')} 失败${detail ? `：${detail}` : ''}`)
  }
}

async function readDesktopVersion(root = repoRoot) {
  const manifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  if (typeof manifest.version !== 'string' || !manifest.version.trim()) {
    throw new Error('package.json 缺少有效 version')
  }
  return manifest.version.trim()
}

function currentDmgFileName(version, arch = process.arch, profile = desktopProfile()) {
  if (!/^[0-9A-Za-z.+_-]+$/u.test(version)) throw new Error(`Desktop 版本无效：${version}`)
  if (arch !== 'arm64') throw new Error(`macOS 正式包只支持 arm64，当前是 ${arch}`)
  return nativeArtifacts('darwin', arch, version, profile).installer
}

async function resolveCurrentDmg({
  root = repoRoot,
  version,
  arch = process.arch,
  ensureAccessible = access,
} = {}) {
  const resolvedVersion = version ?? (await readDesktopVersion(root))
  const dmgPath = resolveGeneratedPath(
    root,
    'desktopRelease',
    currentDmgFileName(resolvedVersion, arch)
  )
  try {
    await ensureAccessible(dmgPath)
  } catch {
    throw new Error(`未找到当前版本 macOS DMG：${dmgPath}`)
  }
  return dmgPath
}

function assertDeveloperIdSignature(signature, dmgPath) {
  if (!signature.includes(`Authority=${developerIdIdentity}`)) {
    throw new Error(`${dmgPath} 不是预期的 Developer ID Application 签名`)
  }
  if (!signature.includes(`TeamIdentifier=${developerTeamId}`)) {
    throw new Error(`${dmgPath} 签名 TeamIdentifier 不匹配 ${developerTeamId}`)
  }
}

async function verifyDeveloperIdSignature(dmgPath, execute = executeCommand) {
  await execute('codesign', ['--verify', '--strict', '--verbose=2', dmgPath])
  const signature = await execute('codesign', ['-dv', '--verbose=4', dmgPath])
  assertDeveloperIdSignature(signature, dmgPath)
}

async function ensureDeveloperIdSignature(dmgPath, execute = executeCommand) {
  let hasValidSignature = true
  try {
    await execute('codesign', ['--verify', '--strict', '--verbose=2', dmgPath])
  } catch {
    hasValidSignature = false
  }

  if (!hasValidSignature) {
    await execute('codesign', ['--force', '--timestamp', '--sign', developerIdIdentity, dmgPath])
  }
  await verifyDeveloperIdSignature(dmgPath, execute)
  return hasValidSignature ? 'existing' : 'created'
}

async function hasStapledTicket(dmgPath, execute = executeCommand) {
  try {
    await execute('xcrun', ['stapler', 'validate', dmgPath])
    return true
  } catch {
    return false
  }
}

async function verifyFinalizedDmg(dmgPath, execute = executeCommand) {
  await execute('hdiutil', ['verify', dmgPath])
  await verifyDeveloperIdSignature(dmgPath, execute)
  await execute('xcrun', ['stapler', 'validate', dmgPath])
  await execute('spctl', [
    '--assess',
    '--type',
    'open',
    '--context',
    'context:primary-signature',
    '--verbose=4',
    dmgPath,
  ])
}

async function sha512File(filePath) {
  const hash = createHash('sha512')
  for await (const chunk of createReadStream(filePath)) hash.update(chunk)
  return hash.digest('base64')
}

async function sha256File(filePath) {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(filePath)) hash.update(chunk)
  return hash.digest('hex')
}

function dmgIdentity(name) {
  const match = /^VelarOS-(Lite|Pro)-([0-9][0-9A-Za-z.+_-]*)-arm64\.dmg$/u.exec(name)
  if (!match) throw new Error(`macOS DMG 文件名无效：${name}`)
  return { profile: match[1].toLowerCase(), version: match[2] }
}

function resolveMacReleaseAssets(dmgPath) {
  const dmgName = basename(dmgPath)
  const { version, profile } = dmgIdentity(dmgName)
  const outputDirectory = dirname(dmgPath)
  const zipPath = join(outputDirectory, nativeArtifacts('darwin', 'arm64', version, profile).update)
  return {
    dmgPath,
    dmgBlockmapPath: `${dmgPath}.blockmap`,
    zipPath,
    zipBlockmapPath: `${zipPath}.blockmap`,
    metadataPath: join(outputDirectory, 'latest-mac.yml'),
  }
}

async function findApplicationBundles(root) {
  const applications = []
  for (const entry of await readdir(root, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const path = join(root, entry.name)
    if (entry.name.endsWith('.app')) applications.push(path)
    else applications.push(...(await findApplicationBundles(path)))
  }
  return applications
}

async function verifyNotarizedUpdateZip(zipPath, execute = executeCommand, onVerifiedApplication) {
  const extractionRoot = await mkdtemp(join(tmpdir(), 'velaros-mac-update-'))
  try {
    await execute('ditto', ['-x', '-k', zipPath, extractionRoot])
    const applications = await findApplicationBundles(extractionRoot)
    if (applications.length !== 1) {
      throw new Error(`${zipPath} 必须只包含一个顶层 .app，实际 ${applications.length} 个`)
    }
    const appPath = applications[0]
    await execute('codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath])
    const signature = await execute('codesign', ['-dv', '--verbose=4', appPath])
    assertDeveloperIdSignature(signature, appPath)
    await execute('xcrun', ['stapler', 'validate', appPath])
    await execute('spctl', ['--assess', '--type', 'execute', '--verbose=4', appPath])
    return await onVerifiedApplication?.(appPath)
  } finally {
    await rm(extractionRoot, { recursive: true, force: true })
  }
}

async function verifyBlockmapMatchesArtifact(
  artifactPath,
  blockmapPath,
  buildBlockMapFile = buildBlockMap
) {
  const root = await mkdtemp(join(tmpdir(), 'velaros-blockmap-verify-'))
  const rebuiltPath = join(root, 'rebuilt.blockmap')
  try {
    const updateInfo = await buildBlockMapFile(artifactPath, 'gzip', rebuiltPath)
    const [artifactStat, actualSha512, expectedBlockmap, rebuiltBlockmap] = await Promise.all([
      stat(artifactPath),
      sha512File(artifactPath),
      readFile(blockmapPath),
      readFile(rebuiltPath),
    ])
    if (updateInfo.size !== artifactStat.size || updateInfo.sha512 !== actualSha512) {
      throw new Error(`${artifactPath} blockmap 生成器返回的文件身份不匹配`)
    }
    if (expectedBlockmap.length === 0 || !expectedBlockmap.equals(rebuiltBlockmap)) {
      throw new Error(`${blockmapPath} 与 ${artifactPath} 不匹配`)
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}

function locateDmgUpdateRecord(metadata, metadataPath, dmgName) {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new Error(`${metadataPath} 必须是 YAML 对象`)
  }
  if (!Array.isArray(metadata.files)) {
    throw new Error(`${metadataPath} 缺少 files 数组`)
  }
  const matches = metadata.files.filter(
    (entry) => entry && typeof entry === 'object' && entry.url === dmgName
  )
  if (matches.length !== 1) {
    throw new Error(`${metadataPath} 必须只包含一条 ${dmgName} 记录`)
  }
  return matches[0]
}

async function verifyDmgUpdateMetadata({
  dmgPath,
  metadataPath,
  blockmapPath,
  expectedSize,
  expectedSha512,
}) {
  const [dmgStat, blockmapStat, actualSha512, metadataBody] = await Promise.all([
    stat(dmgPath),
    stat(blockmapPath),
    sha512File(dmgPath),
    readFile(metadataPath, 'utf8'),
  ])
  if (!blockmapStat.isFile() || blockmapStat.size === 0) {
    throw new Error(`${blockmapPath} 缺失或为空`)
  }
  if (dmgStat.size !== expectedSize || actualSha512 !== expectedSha512) {
    throw new Error('最终 DMG 在更新元数据生成期间发生了变化')
  }

  const metadata = parseYaml(metadataBody, { schema: JSON_SCHEMA })
  const dmgName = basename(dmgPath)
  const record = locateDmgUpdateRecord(metadata, metadataPath, dmgName)
  if (record.size !== dmgStat.size || record.sha512 !== actualSha512) {
    throw new Error(`${metadataPath} 与最终 DMG 不匹配`)
  }
  if (
    metadata.path === dmgName &&
    ((metadata.size !== undefined && metadata.size !== dmgStat.size) ||
      metadata.sha512 !== actualSha512)
  ) {
    throw new Error(`${metadataPath} 主产物记录与最终 DMG 不匹配`)
  }
}

async function verifyMacReleaseAssets(
  dmgPath,
  { execute = executeCommand, buildBlockMapFile = buildBlockMap } = {}
) {
  const assets = resolveMacReleaseAssets(dmgPath)
  const [dmgStat, zipStat, dmgSha512, zipSha512, metadataBody] = await Promise.all([
    stat(assets.dmgPath),
    stat(assets.zipPath),
    sha512File(assets.dmgPath),
    sha512File(assets.zipPath),
    readFile(assets.metadataPath, 'utf8'),
  ])
  const metadata = parseYaml(metadataBody, { schema: JSON_SCHEMA })
  for (const [path, size, sha512] of [
    [assets.dmgPath, dmgStat.size, dmgSha512],
    [assets.zipPath, zipStat.size, zipSha512],
  ]) {
    const record = locateDmgUpdateRecord(metadata, assets.metadataPath, basename(path))
    if (record.size !== size || record.sha512 !== sha512) {
      throw new Error(`${assets.metadataPath} 与 ${path} 不匹配`)
    }
  }

  await verifyNotarizedUpdateZip(assets.zipPath, execute)
  await verifyBlockmapMatchesArtifact(assets.dmgPath, assets.dmgBlockmapPath, buildBlockMapFile)
  await verifyBlockmapMatchesArtifact(assets.zipPath, assets.zipBlockmapPath, buildBlockMapFile)
  return assets
}

async function writeMacReleaseAttestations(assets, { outputPath, hashFile = sha256File } = {}) {
  const { version, profile } = dmgIdentity(basename(assets.dmgPath))
  const destination =
    outputPath ??
    resolveGeneratedPath(repoRoot, 'releaseMetadata', `mac-${profile}-release-attestations.json`)
  const statuses = [
    [assets.dmgPath, basename(assets.dmgPath), 'notarized'],
    [assets.zipPath, basename(assets.zipPath), 'notarized'],
    [assets.dmgBlockmapPath, basename(assets.dmgBlockmapPath), 'verified'],
    [assets.zipBlockmapPath, basename(assets.zipBlockmapPath), 'verified'],
    [assets.metadataPath, releaseMetadataName('latest-mac.yml', version, profile), 'verified'],
  ]
  const artifacts = {}
  for (const [path, fileName, signatureStatus] of statuses) {
    artifacts[fileName] = {
      sha256: await hashFile(path),
      signatureStatus,
    }
  }
  await mkdir(dirname(destination), { recursive: true })
  await writeFile(destination, `${JSON.stringify({ schemaVersion: 1, artifacts }, null, 2)}\n`)
  return destination
}

async function refreshDmgUpdateMetadata(
  dmgPath,
  { buildBlockMapFile = buildBlockMap, metadataFileName = 'latest-mac.yml' } = {}
) {
  const outputDirectory = dirname(dmgPath)
  const dmgName = basename(dmgPath)
  const metadataPath = join(outputDirectory, metadataFileName)
  const blockmapPath = `${dmgPath}.blockmap`
  const temporarySuffix = `${process.pid}-${randomUUID()}`
  const temporaryBlockmapPath = `${blockmapPath}.tmp-${temporarySuffix}`
  const temporaryMetadataPath = `${metadataPath}.tmp-${temporarySuffix}`

  try {
    const updateInfo = await buildBlockMapFile(dmgPath, 'gzip', temporaryBlockmapPath)
    if (
      !updateInfo ||
      !Number.isSafeInteger(updateInfo.size) ||
      updateInfo.size <= 0 ||
      typeof updateInfo.sha512 !== 'string' ||
      !updateInfo.sha512
    ) {
      throw new Error(`无法为 ${dmgName} 生成更新元数据`)
    }

    const metadata = parseYaml(await readFile(metadataPath, 'utf8'), {
      schema: JSON_SCHEMA,
    })
    const record = locateDmgUpdateRecord(metadata, metadataPath, dmgName)
    record.size = updateInfo.size
    record.sha512 = updateInfo.sha512
    if (metadata.path === dmgName) {
      metadata.size = updateInfo.size
      metadata.sha512 = updateInfo.sha512
    }

    await writeFile(
      temporaryMetadataPath,
      serializeYaml(metadata, {
        schema: JSON_SCHEMA,
        lineWidth: -1,
        noCompatMode: true,
        noRefs: true,
      }),
      { encoding: 'utf8', flag: 'wx' }
    )
    await rename(temporaryBlockmapPath, blockmapPath)
    await rename(temporaryMetadataPath, metadataPath)
    await verifyDmgUpdateMetadata({
      dmgPath,
      metadataPath,
      blockmapPath,
      expectedSize: updateInfo.size,
      expectedSha512: updateInfo.sha512,
    })
    return {
      blockmapPath,
      metadataPath,
      size: updateInfo.size,
      sha512: updateInfo.sha512,
    }
  } finally {
    await Promise.all([
      rm(temporaryBlockmapPath, { force: true }),
      rm(temporaryMetadataPath, { force: true }),
    ])
  }
}

async function finalizeMacDmg({
  dmgPath,
  environment = process.env,
  host = { platform: process.platform, arch: process.arch },
  resolveDmg = resolveCurrentDmg,
  ensureSignature = ensureDeveloperIdSignature,
  checkStapledTicket = hasStapledTicket,
  notarizeDmg = notarizeWithElectron,
  refreshMetadata = refreshDmgUpdateMetadata,
  verifyDmg = verifyFinalizedDmg,
  verifyReleaseAssets = verifyMacReleaseAssets,
  writeAttestations = writeMacReleaseAttestations,
} = {}) {
  if (host.platform !== 'darwin' || host.arch !== 'arm64') {
    throw new Error(`macOS DMG 最终化要求 darwin-arm64，当前是 ${host.platform}-${host.arch}`)
  }
  const resolvedDmgPath = dmgPath ?? (await resolveDmg())
  const signatureAction = await ensureSignature(resolvedDmgPath)
  const reusedNotarization = await checkStapledTicket(resolvedDmgPath)
  if (!reusedNotarization) {
    console.info(`正在公证 macOS DMG：${resolvedDmgPath}`)
    await notarizeDmg({
      appPath: resolvedDmgPath,
      ...resolveNotarizationCredentials(environment),
    })
  }
  const updateMetadata = await refreshMetadata(resolvedDmgPath)
  await verifyDmg(resolvedDmgPath)
  const releaseAssets = await verifyReleaseAssets(resolvedDmgPath)
  const attestationsPath = await writeAttestations(releaseAssets)
  console.info(
    `macOS DMG 最终门禁通过：${resolvedDmgPath} ` +
      `(签名=${signatureAction}，公证=${reusedNotarization ? 'reused' : 'created'})`
  )
  return {
    dmgPath: resolvedDmgPath,
    signatureAction,
    notarizationAction: reusedNotarization ? 'reused' : 'created',
    updateMetadata,
    attestationsPath,
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  finalizeMacDmg().catch((error) => {
    console.error(`✗ ${error instanceof Error ? error.message : String(error)}`)
    process.exitCode = 1
  })
}

export {
  assertDeveloperIdSignature,
  currentDmgFileName,
  ensureDeveloperIdSignature,
  finalizeMacDmg,
  hasStapledTicket,
  refreshDmgUpdateMetadata,
  resolveMacReleaseAssets,
  resolveCurrentDmg,
  resolveNotarizationCredentials,
  verifyDeveloperIdSignature,
  verifyDmgUpdateMetadata,
  verifyFinalizedDmg,
  verifyMacReleaseAssets,
  verifyNotarizedUpdateZip,
  writeMacReleaseAttestations,
}
