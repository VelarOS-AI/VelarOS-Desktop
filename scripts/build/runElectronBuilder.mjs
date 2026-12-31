#!/usr/bin/env node
// 用途：在原生宿主顺序打包完整介质和共享核心更新，保持各自的完整回退与签名门禁。
import { spawn } from 'node:child_process'
import {
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  realpath,
  rename,
  rm,
  writeFile,
} from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { finalizeWindowsUpdate } from './finalizeWindowsUpdate.mjs'
import yaml from 'js-yaml'
import { assertNativePackageHost } from './assertNativePackageHost.mjs'
import {
  coreBuilderConfig,
  updatePayload,
  desktopProfile,
  editionName,
  nativeArtifacts,
  releaseMetadataName,
} from './desktopProfile.mjs'
import { prepareDesktopResources } from './desktopResources.mjs'
import { prepareNodeRuntimePackages } from './nodeRuntimePackages.mjs'
import { windowsElectronNodeBuilderConfig } from './windowsElectronNodeLauncher.mjs'

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const requireFromBuildScript = createRequire(import.meta.url)
const electronBuilderCli = requireFromBuildScript.resolve('electron-builder/cli.js')
const prebuildRoot = join(repoRoot, 'node_modules', 'better-sqlite3', 'prebuilds')
const cacheRoot = resolveGeneratedPath(repoRoot, 'buildCache', 'better-sqlite3-prebuilds')
const canvasScopeRoot = join(repoRoot, 'node_modules', '@napi-rs')
const canvasCacheRoot = resolveGeneratedPath(repoRoot, 'buildCache', 'canvas-native-packages')
const supportedPlatforms = new Set(['darwin', 'linux', 'win32'])
const supportedArchitectures = new Set(['arm64', 'x64'])

async function moveFileIfAbsent(source, destination) {
  await rename(source, destination).catch((error) => {
    if (error?.code !== 'EEXIST') throw error
  })
}

async function restoreCachedPrebuilds() {
  await mkdir(prebuildRoot, { recursive: true })
  const cached = await readdir(cacheRoot).catch(() => [])
  for (const name of cached) {
    await moveFileIfAbsent(join(cacheRoot, name), join(prebuildRoot, name))
  }
  await rm(cacheRoot, { recursive: true, force: true })
}

async function restoreCachedCanvasPackages() {
  await mkdir(canvasScopeRoot, { recursive: true })
  const cached = await readdir(canvasCacheRoot).catch(() => [])
  for (const name of cached) {
    await moveFileIfAbsent(join(canvasCacheRoot, name), join(canvasScopeRoot, name))
  }
  await rm(canvasCacheRoot, { recursive: true, force: true })
}

function currentCanvasPackageName() {
  if (process.platform === 'darwin') return `canvas-darwin-${process.arch}`
  if (process.platform === 'win32') return `canvas-win32-${process.arch}-msvc`
  const configuredLibc = process.env.VELAROS_LIBC
  const detectedLibc = process.report.getReport().header.glibcVersionRuntime ? 'gnu' : 'musl'
  const libc = configuredLibc ?? detectedLibc
  if (libc !== 'gnu' && libc !== 'musl') {
    throw new Error(`不支持的 Linux libc：${libc}`)
  }
  return `canvas-linux-${process.arch}-${libc}`
}

async function isolateCurrentCanvasPackage() {
  await restoreCachedCanvasPackages()
  await mkdir(canvasCacheRoot, { recursive: true })
  const expected = currentCanvasPackageName()
  const available = (await readdir(canvasScopeRoot, { withFileTypes: true }))
    .filter((entry) => entry.isDirectory() && entry.name.startsWith('canvas-'))
    .map((entry) => entry.name)
  if (!available.includes(expected)) throw new Error(`缺少 Canvas 原生包：@napi-rs/${expected}`)
  for (const name of available) {
    if (name === expected) continue
    await moveFileIfAbsent(join(canvasScopeRoot, name), join(canvasCacheRoot, name))
  }
  console.log(`packaging Canvas with @napi-rs/${expected}`)
}

async function isolateCurrentPrebuild() {
  if (!supportedPlatforms.has(process.platform) || !supportedArchitectures.has(process.arch)) {
    throw new Error(`不支持的原生依赖发布目标：${process.platform}-${process.arch}`)
  }
  await restoreCachedPrebuilds()
  await mkdir(cacheRoot, { recursive: true })
  const expected = `${process.platform}-${process.arch}.node`
  const available = (await readdir(prebuildRoot)).filter((name) => name.endsWith('.node'))
  if (!available.includes(expected)) throw new Error(`缺少 better-sqlite3 预编译文件：${expected}`)
  for (const name of available) {
    if (name === expected) continue
    await moveFileIfAbsent(join(prebuildRoot, name), join(cacheRoot, name))
  }
  console.log(`packaging better-sqlite3 with ${expected}`)
}

async function runBuilder(args, environment) {
  await new Promise((resolveRun, rejectRun) => {
    const child = spawn(process.execPath, [electronBuilderCli, ...args], {
      cwd: repoRoot,
      env: environment,
      stdio: 'inherit',
    })
    child.once('error', rejectRun)
    child.once('exit', (code, signal) => {
      if (code === 0) resolveRun()
      else
        rejectRun(
          new Error(`electron-builder ${signal ? `收到 ${signal}` : `退出码 ${String(code)}`}`)
        )
    })
  })
}

const cache = resolveGeneratedPath(repoRoot, 'buildCache')
const lock = join(cache, 'desktop-package.lock')
const releaseDirectory = resolveGeneratedPath(repoRoot, 'desktopRelease')

export function desktopBuildPlan(args, platform, environment = process.env) {
  const switches = args.filter((arg) => arg === '--both' || arg === '--core')
  const [target, publish, policy, ...extra] = args.filter((arg) => !switches.includes(arg))
  const nativeTarget = { darwin: '--mac', win32: '--win', linux: '--linux' }[platform]
  const both = switches.includes('--both')
  if (
    switches.length > 1 ||
    extra.length ||
    publish !== '--publish' ||
    policy !== 'never' ||
    !nativeTarget ||
    (target !== nativeTarget && (target !== '--dir' || both))
  )
    throw new Error('打包参数必须指定本机目标、--publish never 和至多一种打包规格')
  const mode = updatePayload(environment.VELAROS_DESKTOP_UPDATES ?? (both ? 'core' : 'release'))
  const coreOnly = switches.includes('--core')
  const profiles = both
    ? ['lite', 'pro']
    : coreOnly
      ? []
      : [desktopProfile(environment.VELAROS_DESKTOP_PROFILE ?? 'pro')]
  return { target, profiles, includeCore: coreOnly || (target !== '--dir' && mode === 'core') }
}

async function buildPayload(target, profile, core, configure, nodePackages, options = {}) {
  const stage = await mkdtemp(join(cache, 'desktop-resources-'))
  try {
    const seed = await prepareDesktopResources(repoRoot, stage, profile, {
      core,
      nodePackages,
      // 本机 ad-hoc 验收包没有 Developer ID，跳过对插件和 Node 种子的正式签名。
      signMacFeatures:
        process.platform === 'darwin' && target !== '--dir' && options.signMac !== false,
    })
    const environment = {
      ...process.env,
      VELAROS_DESKTOP_PROFILE: profile,
      VELAROS_DESKTOP_EDITION: core ? 'Core' : editionName(profile),
      VELAROS_DESKTOP_STAGE: basename(stage),
      VELAROS_DESKTOP_PAYLOAD: core ? 'core' : 'installer',
      VELAROS_DESKTOP_SEED_ID: seed.id,
    }
    const builderArgs = [target, '--publish', 'never']
    if (core || configure || process.platform === 'win32') {
      const base = yaml.load(await readFile(join(repoRoot, 'electron-builder.yml'), 'utf8'))
      const config = core ? coreBuilderConfig(base, process.platform) : base
      if (process.platform === 'win32') windowsElectronNodeBuilderConfig(config)
      const path = join(lock, 'builder.json')
      await writeFile(path, JSON.stringify(configure ? configure(config) : config))
      builderArgs.push('--config', path)
    }
    await runBuilder(builderArgs, environment)
    return seed.id
  } finally {
    await rm(stage, { recursive: true, force: true })
  }
}

async function finalizeFullBuild(platform, version, profile, seedId) {
  const { installer, update, metadata } = nativeArtifacts(platform, process.arch, version, profile)
  let attestationsPath
  if (platform === 'darwin') {
    const { finalizeMacDmg } = await import('./finalizeMacDmg.mjs')
    const result = await finalizeMacDmg({ dmgPath: join(releaseDirectory, installer) })
    attestationsPath = result.attestationsPath
  }
  if (platform === 'win32') await finalizeWindowsUpdate(releaseDirectory, update)
  await copyFile(
    join(releaseDirectory, metadata),
    join(releaseDirectory, releaseMetadataName(metadata, version, profile))
  )
  return { profile, seedId, attestationsPath }
}

/** 单个打包作业独占工作树内的原生依赖暂存目录。 */
export async function withNativePackageInputs(build) {
  await mkdir(cache, { recursive: true })
  for (const directory of [prebuildRoot, canvasScopeRoot, cache]) {
    if (!(await realpath(directory)).startsWith(`${repoRoot}${sep}`))
      throw new Error(`打包写路径越出 worktree：${directory}`)
  }
  await mkdir(lock).catch((error) => {
    if (error.code !== 'EEXIST') throw error
    throw new Error(`已有打包作业；若前次异常退出，确认进程结束后清理 ${lock}`)
  })
  try {
    await isolateCurrentPrebuild()
    await isolateCurrentCanvasPackage()
    // All three media share the same signed seed bytes, including the secure timestamp.
    const nodePackages = join(lock, 'node-packages')
    let prepared
    return await build(async (target, profile, core, configure, options) => {
      prepared ??= prepareNodeRuntimePackages(repoRoot, nodePackages, {
        signMacSeed:
          process.platform === 'darwin' && target !== '--dir' && options?.signMac !== false,
        previousMacPackages: process.env.VELAROS_DESKTOP_PREVIOUS_MAC_PACKAGES,
      })
      await prepared
      return buildPayload(target, profile, core, configure, nodePackages, options)
    })
  } finally {
    try {
      await Promise.all([restoreCachedPrebuilds(), restoreCachedCanvasPackages()])
    } finally {
      await rm(lock, { recursive: true, force: true })
    }
  }
}

async function buildDesktop(args) {
  const { platform, arch } = process
  const { target, profiles, includeCore } = desktopBuildPlan(args, platform)
  if (target !== '--dir') assertNativePackageHost(platform)
  const { version } = JSON.parse(await readFile(join(repoRoot, 'package.json'), 'utf8'))
  await withNativePackageInputs(async (pack) => {
    const fullBuilds = []
    for (const profile of profiles) {
      const seedId = await pack(target, profile, false)
      if (target !== '--dir')
        fullBuilds.push(await finalizeFullBuild(platform, version, profile, seedId))
    }
    if (includeCore) {
      const seedId = await pack(target, 'pro', true)
      if (target === '--dir') return
      const { finalizeCoreUpdate } = await import('./finalizeCoreUpdate.mjs')
      const { verifyNotarizedUpdateZip } = await import('./finalizeMacDmg.mjs')
      await finalizeCoreUpdate({
        output: join(repoRoot, 'artifacts/core'),
        releaseDirectory,
        platform,
        arch,
        version,
        seedId,
        fullBuilds,
        verifyMacZip: verifyNotarizedUpdateZip,
      })
    }
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await buildDesktop(process.argv.slice(2))
}
