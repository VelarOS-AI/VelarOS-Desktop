#!/usr/bin/env node
// 用途：一键按依赖顺序构建已链接 Platform、Desktop packages 与 Electron 应用；输入和产物均未变化时跳过。

import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { verifyElectronOutput } from './verifyElectronOutput.mjs'

const ScriptDirectory = dirname(fileURLToPath(import.meta.url))
const DesktopRoot = resolve(ScriptDirectory, '../..')
const StateDirectory = resolveGeneratedPath(DesktopRoot, 'workspaceState')
const CachePath = resolve(StateDirectory, 'desktop-build-cache-v1.json')
const LockPath = resolve(StateDirectory, 'desktop-build-incremental.lock')
const CacheSchemaVersion = 1
const IgnoredInputDirectoryNames = new Set([
  '.cache',
  '.turbo',
  '.vite',
  'coverage',
  'dist',
  'node_modules',
  'artifacts',
  'build',
])

function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'))
}

function updateHashWithFile(hash, path, label) {
  hash.update(`file\0${label}\0`)
  hash.update(readFileSync(path))
  hash.update('\0')
}

function updateHashWithTree(hash, root, label, options = {}) {
  if (!existsSync(root)) {
    hash.update(`missing\0${label}\0`)
    return
  }

  const ignoredDirectories = options.ignoredDirectories ?? new Set()
  const visit = (directory, displayDirectory) => {
    const entries = readdirSync(directory, { withFileTypes: true }).sort((left, right) =>
      left.name.localeCompare(right.name)
    )
    for (const entry of entries) {
      if (entry.isDirectory() && ignoredDirectories.has(entry.name)) continue
      const absolutePath = resolve(directory, entry.name)
      const displayPath = `${displayDirectory}/${entry.name}`
      if (entry.isDirectory()) {
        visit(absolutePath, displayPath)
      } else if (entry.isSymbolicLink()) {
        hash.update(`link\0${displayPath}\0${readlinkSync(absolutePath)}\0`)
      } else if (entry.isFile()) {
        updateHashWithFile(hash, absolutePath, displayPath)
      }
    }
  }

  visit(root, label)
}

function fingerprint(label, appendInputs) {
  const hash = createHash('sha256')
  hash.update(`velaros-desktop-incremental-v${CacheSchemaVersion}\0${label}\0`)
  hash.update(`${process.platform}\0${process.arch}\0${process.version}\0`)
  appendInputs(hash)
  return hash.digest('hex')
}

function outputFingerprint(label, paths) {
  if (
    paths.some(
      (path) => !existsSync(path) || (!statSync(path).isDirectory() && !statSync(path).isFile())
    )
  ) {
    return null
  }
  return fingerprint(`${label}:output`, (hash) => {
    for (const path of paths) {
      const display = relative(DesktopRoot, path) || '.'
      if (statSync(path).isDirectory()) updateHashWithTree(hash, path, display)
      else updateHashWithFile(hash, path, display)
    }
  })
}

function readCache() {
  if (!existsSync(CachePath)) return { schemaVersion: CacheSchemaVersion, stages: {} }
  try {
    const cache = readJson(CachePath)
    if (cache.schemaVersion !== CacheSchemaVersion || typeof cache.stages !== 'object') {
      return { schemaVersion: CacheSchemaVersion, stages: {} }
    }
    return cache
  } catch {
    return { schemaVersion: CacheSchemaVersion, stages: {} }
  }
}

function writeCache(cache) {
  mkdirSync(StateDirectory, { recursive: true })
  const temporaryPath = `${CachePath}.${process.pid}.tmp`
  writeFileSync(temporaryPath, `${JSON.stringify(cache, null, 2)}\n`, 'utf8')
  renameSync(temporaryPath, CachePath)
}

function isProcessAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

function acquireLock() {
  mkdirSync(StateDirectory, { recursive: true })
  if (existsSync(LockPath)) {
    const ownerPid = Number.parseInt(readFileSync(LockPath, 'utf8'), 10)
    if (isProcessAlive(ownerPid)) {
      throw new Error(`已有一键增量构建正在运行（pid ${ownerPid}）。`)
    }
    rmSync(LockPath, { force: true })
  }

  let descriptor
  try {
    descriptor = openSync(LockPath, 'wx')
    writeFileSync(descriptor, `${process.pid}\n`, 'utf8')
  } catch (error) {
    if (descriptor !== undefined) closeSync(descriptor)
    throw new Error(`无法取得构建锁：${error.message}`)
  }
  closeSync(descriptor)
  return () => rmSync(LockPath, { force: true })
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, { cwd, env: process.env, stdio: 'inherit' })
  if (result.error) throw new Error(`无法启动 ${command}：${result.error.message}`)
  if (result.status !== 0) {
    const detail = result.status === null ? `signal ${result.signal}` : `exit ${result.status}`
    throw new Error(`${command} ${args.join(' ')} 失败（${detail}）`)
  }
}

function resolveLinkedPlatformRoot() {
  const linkedAgentRoot = resolve(DesktopRoot, 'node_modules/@velaros-ai/agent')
  if (!existsSync(linkedAgentRoot)) return null

  const sourceRoot = realpathSync(linkedAgentRoot)
  if (sourceRoot === linkedAgentRoot || sourceRoot.startsWith(resolve(DesktopRoot, 'node_modules'))) {
    return null
  }

  const candidate = resolve(sourceRoot, '../..')
  const manifestPath = resolve(candidate, 'package.json')
  if (!existsSync(manifestPath)) return null
  const manifest = readJson(manifestPath)
  if (manifest.scripts?.['build:incremental'] !== undefined) return candidate
  return null
}

function listDesktopPackageDirectories() {
  const root = resolve(DesktopRoot, 'packages')
  return readdirSync(root, { withFileTypes: true })
    .filter(
      (entry) => entry.isDirectory() && existsSync(resolve(root, entry.name, 'package.json'))
    )
    .map((entry) => resolve(root, entry.name))
    .sort()
}

function desktopPackageInputFingerprint(packageDirectories) {
  return fingerprint('desktop-packages:input', (hash) => {
    for (const path of [
      resolve(DesktopRoot, 'bun.lock'),
      resolve(DesktopRoot, 'package.json'),
      resolve(DesktopRoot, 'scripts/build/buildPackageTopology.mjs'),
      resolve(DesktopRoot, 'tsconfig.json'),
      resolve(DesktopRoot, 'tsconfig.node.json'),
    ]) {
      if (existsSync(path)) updateHashWithFile(hash, path, relative(DesktopRoot, path))
    }
    for (const directory of packageDirectories) {
      updateHashWithTree(hash, directory, relative(DesktopRoot, directory), {
        ignoredDirectories: IgnoredInputDirectoryNames,
      })
    }
  })
}

function declaredVelarosPackageRoots() {
  const manifest = readJson(resolve(DesktopRoot, 'package.json'))
  const names = new Set(
    [...Object.keys(manifest.dependencies ?? {}), ...Object.keys(manifest.devDependencies ?? {})]
      .filter((name) => name.startsWith('@velaros-ai/'))
  )
  return [...names]
    .sort()
    .map((name) => ({ name, root: resolve(DesktopRoot, 'node_modules', name) }))
    .filter((entry) => existsSync(entry.root))
}

function electronInputFingerprint(packageDirectories) {
  const sourceTrees = [
    'src',
    'apps',
    'tsconfig/typecheck',
    'resources',
    'scripts/provider-scripts',
  ]
  const sourceFiles = [
    'bun.lock',
    'electron.vite.config.ts',
    'package.json',
    'scripts/build/mainBundledPlatformPackages.json',
    'scripts/build/mainExternalEsmPlatformPackages.json',
    'tsconfig.json',
    'tsconfig.node.json',
    'tsconfig.web.json',
  ]

  return fingerprint('electron-app:input', (hash) => {
    for (const relativePath of sourceTrees) {
      const path = resolve(DesktopRoot, relativePath)
      updateHashWithTree(hash, path, relativePath, {
        ignoredDirectories: IgnoredInputDirectoryNames,
      })
    }
    for (const relativePath of sourceFiles) {
      const path = resolve(DesktopRoot, relativePath)
      if (existsSync(path)) updateHashWithFile(hash, path, relativePath)
    }
    for (const directory of packageDirectories) {
      updateHashWithTree(
        hash,
        resolve(directory, 'dist'),
        `${relative(DesktopRoot, directory)}/dist`
      )
    }
    for (const entry of declaredVelarosPackageRoots()) {
      updateHashWithTree(hash, resolve(entry.root, 'dist'), `linked/${entry.name}/dist`)
    }
  })
}

function shouldSkipStage(cache, name, inputFingerprint, currentOutputFingerprint, force) {
  const previous = cache.stages[name]
  return (
    !force &&
    previous?.inputFingerprint === inputFingerprint &&
    previous.outputFingerprint &&
    previous.outputFingerprint === currentOutputFingerprint
  )
}

function recordStage(cache, name, inputFingerprint, builtOutputFingerprint) {
  if (!builtOutputFingerprint) throw new Error(`${name} 构建后仍缺少完整产物。`)
  cache.stages[name] = { inputFingerprint, outputFingerprint: builtOutputFingerprint }
  writeCache(cache)
}

function parseOptions(argv) {
  const options = { force: false }
  for (const arg of argv) {
    if (arg === '--force') options.force = true
    else if (arg === '--help' || arg === '-h') options.help = true
    else throw new Error(`未知参数：${arg}`)
  }
  return options
}

function printHelp() {
  console.log(`VelarOS Desktop 一键增量构建

用法：
  bun run build:incremental
  bun run build:incremental -- --force

顺序检查已明确链接的 VelarOS-Platform、Desktop packages、Electron main/preload/renderer。
只有输入指纹和现有产物指纹同时未变化才跳过；--force 强制重建 Desktop 两层。
`)
}

function main() {
  const options = parseOptions(process.argv.slice(2))
  if (options.help) return printHelp()

  const releaseLock = acquireLock()
  try {
    const cache = readCache()
    const platformRoot = resolveLinkedPlatformRoot()
    if (platformRoot) {
      console.log(`▸ 检查已链接 Platform：${platformRoot}`)
      run('bun', ['run', 'build:incremental'], platformRoot)
    } else {
      console.log('· 未使用本地 Platform 链接，跳过 Platform 源码构建。')
    }

    const packageDirectories = listDesktopPackageDirectories()
    const packageInput = desktopPackageInputFingerprint(packageDirectories)
    const packageOutputs = packageDirectories.map((directory) => resolve(directory, 'dist'))
    const currentPackageOutput = outputFingerprint('desktop-packages', packageOutputs)
    if (
      shouldSkipStage(cache, 'desktop-packages', packageInput, currentPackageOutput, options.force)
    ) {
      console.log('· 跳过 Desktop packages（输入与 dist 均未变化）')
    } else {
      console.log('▸ 构建 Desktop packages')
      run('node', ['scripts/build/buildPackageTopology.mjs'], DesktopRoot)
      recordStage(
        cache,
        'desktop-packages',
        packageInput,
        outputFingerprint('desktop-packages', packageOutputs)
      )
    }

    const electronInput = electronInputFingerprint(packageDirectories)
    const electronOutputs = ['main', 'preload', 'renderer'].map((path) =>
      resolveGeneratedPath(DesktopRoot, 'electron', path)
    )
    const currentElectronOutput = outputFingerprint('electron-app', electronOutputs)
    let electronOutputReady = false
    try {
      verifyElectronOutput(DesktopRoot)
      electronOutputReady = true
    } catch {
      // 目录指纹只能证明 Electron 构建根存在；入口缺失、为空或被 tree-shake 时必须重新构建。
    }
    if (
      electronOutputReady &&
      shouldSkipStage(cache, 'electron-app', electronInput, currentElectronOutput, options.force)
    ) {
      console.log('· 跳过 Electron 应用（输入与 build/electron 均未变化）')
    } else {
      console.log('▸ 构建 Electron main / preload / renderer')
      run('bunx', ['electron-vite', 'build'], DesktopRoot)
      verifyElectronOutput(DesktopRoot)
      recordStage(
        cache,
        'electron-app',
        electronInput,
        outputFingerprint('electron-app', electronOutputs)
      )
    }
    run('node', ['scripts/build/checkBundleBudgets.mjs'], DesktopRoot)

    console.log('完成：Platform、Desktop packages 与 Electron 应用均已是当前输入对应产物。')
  } finally {
    releaseLock()
  }
}

try {
  main()
} catch (error) {
  console.error(`一键增量构建失败：${error.message}`)
  process.exit(1)
}
