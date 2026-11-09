#!/usr/bin/env node
// 用途：一键按依赖顺序构建已链接 Platform 与 Electron 应用；输入和产物均未变化时跳过。

import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync,
  existsSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { isPathInside } from './linkedWorkspacePackages.mjs'
import { verifyElectronOutput } from './verifyElectronOutput.mjs'

const ScriptDirectory = dirname(fileURLToPath(import.meta.url))
const DesktopRoot = resolve(ScriptDirectory, '../..')
const StateDirectory = resolveGeneratedPath(DesktopRoot, 'workspaceState')
const CachePath = resolve(StateDirectory, 'desktop-build-cache-v1.json')
const LockPath = resolve(StateDirectory, 'desktop-build-incremental.lock')
const CacheSchemaVersion = 1
const LockOwnerNamePattern =
  /^([1-9]\d*)-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/u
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

function isRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function readBuildCache(cachePath = CachePath) {
  try {
    const cache = readJson(cachePath)
    const isValidStage = (stage) =>
      isRecord(stage) &&
      typeof stage.inputFingerprint === 'string' &&
      stage.inputFingerprint.length > 0 &&
      typeof stage.outputFingerprint === 'string' &&
      stage.outputFingerprint.length > 0
    if (
      !isRecord(cache) ||
      cache.schemaVersion !== CacheSchemaVersion ||
      !isRecord(cache.stages) ||
      !Object.values(cache.stages).every(isValidStage)
    )
      return { schemaVersion: CacheSchemaVersion, stages: {} }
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
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // 只有明确不存在才允许回收；权限不足或未知探测错误不能证明 owner 已退出。
    return error.code !== 'ESRCH'
  }
}

function isSameLockDirectory(lockPath, identity) {
  try {
    const current = lstatSync(lockPath, { bigint: true })
    return current.isDirectory() && current.dev === identity.dev && current.ino === identity.ino
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
}

function removeEmptyLockDirectory(lockPath, identity) {
  if (!isSameLockDirectory(lockPath, identity)) return false
  try {
    rmdirSync(lockPath)
    return true
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTEMPTY' || error.code === 'EEXIST')
      return false
    throw error
  }
}

function removeLockOwner(lockPath, ownerName, identity) {
  if (!isSameLockDirectory(lockPath, identity)) return false
  try {
    unlinkSync(resolve(lockPath, ownerName))
  } catch (error) {
    if (error.code === 'ENOENT') return false
    throw error
  }
  return removeEmptyLockDirectory(lockPath, identity)
}

function readLockOwner(lockPath) {
  try {
    const identity = lstatSync(lockPath, { bigint: true })
    if (!identity.isDirectory()) throw new Error('锁必须是目录。')
    const entries = readdirSync(lockPath, { withFileTypes: true })
    if (entries.length !== 1 || !entries[0].isFile()) throw new Error('缺少唯一 owner 记录。')
    const ownerName = entries[0].name
    const owner = readJson(resolve(lockPath, ownerName))
    if (
      !isRecord(owner) ||
      !Number.isSafeInteger(owner.pid) ||
      owner.pid <= 0 ||
      ownerName.match(LockOwnerNamePattern)?.[1] !== String(owner.pid)
    )
      throw new Error('owner 记录无效。')
    return { identity, ownerName, pid: owner.pid }
  } catch (error) {
    throw new Error(`构建锁身份未知，已保留 ${lockPath}；请确认没有构建进程后再处理。`, {
      cause: error,
    })
  }
}

/** 目录先占位，随机命名的 owner 记录决定释放归属；空锁或坏锁都不能被争用者删除。 */
export function acquireBuildLock(lockPath = LockPath) {
  mkdirSync(dirname(lockPath), { recursive: true })
  try {
    mkdirSync(lockPath)
  } catch (error) {
    if (error.code !== 'EEXIST') throw new Error(`无法取得构建锁 ${lockPath}。`, { cause: error })
    const owner = readLockOwner(lockPath)
    if (isProcessAlive(owner.pid)) throw new Error(`已有一键增量构建正在运行（pid ${owner.pid}）。`)
    if (!removeLockOwner(lockPath, owner.ownerName, owner.identity))
      throw new Error(`构建锁归属已变化，已保留 ${lockPath}。`)
    mkdirSync(lockPath)
  }

  const identity = lstatSync(lockPath, { bigint: true })
  const ownerName = `${process.pid}-${randomUUID()}.json`
  let descriptor
  try {
    descriptor = openSync(resolve(lockPath, ownerName), 'wx')
    try {
      writeFileSync(descriptor, `${JSON.stringify({ pid: process.pid })}\n`, 'utf8')
    } finally {
      closeSync(descriptor)
    }
  } catch (error) {
    if (isSameLockDirectory(lockPath, identity)) {
      if (descriptor !== undefined) rmSync(resolve(lockPath, ownerName), { force: true })
      removeEmptyLockDirectory(lockPath, identity)
    }
    throw new Error(`无法写入构建锁 owner ${lockPath}。`, { cause: error })
  }
  return () => removeLockOwner(lockPath, ownerName, identity)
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
  const linkedPlatformRoot = resolve(DesktopRoot, 'node_modules/@velaros-ai/velaros')
  if (!existsSync(linkedPlatformRoot)) return null

  const sourceRoot = realpathSync(linkedPlatformRoot)
  if (isPathInside(sourceRoot, resolve(DesktopRoot, 'node_modules'))) return null

  const candidate = resolve(sourceRoot, '../..')
  const manifestPath = resolve(candidate, 'package.json')
  if (!existsSync(manifestPath)) return null
  const manifest = readJson(manifestPath)
  if (manifest.scripts?.['build:incremental'] !== undefined) return candidate
  return null
}

function declaredVelarosPackageRoots() {
  const manifest = readJson(resolve(DesktopRoot, 'package.json'))
  const names = new Set(
    [
      ...Object.keys(manifest.dependencies ?? {}),
      ...Object.keys(manifest.devDependencies ?? {}),
    ].filter((name) => name.startsWith('@velaros-ai/'))
  )
  return [...names]
    .sort()
    .map((name) => ({ name, root: resolve(DesktopRoot, 'node_modules', name) }))
    .filter((entry) => existsSync(entry.root))
}

function electronInputFingerprint() {
  // IPC 契约包不单独构建，它的源码直接打进三个进程。
  const sourceTrees = ['src', 'packages/ipc/src', 'tsconfig', 'resources']
  const sourceFiles = [
    'bun.lock',
    'electron.vite.config.ts',
    'package.json',
    'scripts/build/mainBundledPlatformPackages.json',
    'scripts/build/mainExternalEsmPlatformPackages.json',
    'scripts/build/sourceAliases.mjs',
    'tsconfig.json',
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

先让已链接的 VelarOS-Platform 自己增量构建，再构建 Electron main/preload/renderer。
只有输入指纹和现有产物指纹同时未变化才跳过；--force 强制重建 Electron 应用。
`)
}

function main() {
  const options = parseOptions(process.argv.slice(2))
  if (options.help) return printHelp()

  const releaseLock = acquireBuildLock()
  try {
    const cache = readBuildCache()
    const platformRoot = resolveLinkedPlatformRoot()
    if (platformRoot) {
      console.log(`▸ 检查已链接 Platform：${platformRoot}`)
      run('bun', ['run', 'build:incremental'], platformRoot)
    } else {
      console.log('· 未使用本地 Platform 链接，跳过 Platform 源码构建。')
    }

    const electronInput = electronInputFingerprint()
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

    console.log('完成：Platform 与 Electron 应用均已是当前输入对应产物。')
  } finally {
    releaseLock()
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    main()
  } catch (error) {
    console.error(`一键增量构建失败：${error.message}`)
    process.exit(1)
  }
}
