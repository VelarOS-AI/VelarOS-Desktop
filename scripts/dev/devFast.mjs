#!/usr/bin/env node
// 用途：启动 VelarOS Electron 快速开发环境和 main 进程构建链。

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, realpathSync, watch } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveConfig } from 'electron-vite'
import { build as esbuild } from 'esbuild'
import { createLogger, createServer } from 'vite'

import {
  assertInstalledVelarosPackageVersions,
  installedVelarosPackageDistFingerprint,
  isPathInside,
  packageOutputDirectories,
} from '../build/linkedWorkspacePackages.mjs'
import { prepareStandardPython } from '../build/pythonRuntime.mjs'
import { resolveGeneratedPath } from '../generatedPaths.mjs'
import { createRendererPackageSnapshot } from './rendererPackageSnapshot.mjs'

const require = createRequire(import.meta.url)

// 平台包统一从当前仓 node_modules（本机链接的 Platform）的 dist 打进 Electron ESM 主进程；
// 开发与生产使用同一种来源，不要求也不探测固定的兄弟仓目录结构。
//
// ## 这份名单是什么、不是什么（2026-08 定案，动它之前读完）
// 它**不是**「全部 @velaros 依赖」，是「**Electron 主进程内联打包**的那一份」——esbuild 那边
// `packages: 'external'`，所以一个包只有出现在这张别名表里才会被打进主进程 bundle，同时它的
// dist 目录才会内联打包。重建监听还包括下面单独登记的外部 ESM Runtime。renderer 专属包（ui /
// html-artifacts）与工具链包（cli / arch-guard）刻意不在其中：前者打进主进程没有
// 意义，后者进了监听面只会让主进程被不相干的改动反复重启。所以这里**不能**无脑等于
// `package.json` 的依赖集，只能是它的一个子集。
//
// ## 但它必须跟着单源长：脱节要机械红，不许静默
// 这张表曾因手抄而在包改名后留下失效条目。现在通过
// 「名单 ⊆ package.json 声明的依赖」的 fail-fast 保证它跟随真实依赖：再有一次改名，
// `bun run dev` 当场抛，而不是安静地少打一个包。
//
// 生产构建不读这份名单：electron-vite 的 external 只留原生模块与外部 ESM 平台包，其余一律内联，结果与
// 这里一致；名单只给 esbuild 指明要内联谁，arch-guard 的 main-bundle-platform-packages 检查它登记完整。
const MainBundledPlatformPackages = require('../build/mainBundledPlatformPackages.json')
// 原生 ESM Runtime 保留包内 worker / WASM / 模板路径，变更后同样重启主进程。
const MainExternalEsmPlatformPackages = require('../build/mainExternalEsmPlatformPackages.json')
const MainPlatformPackages = [
  ...new Set([...MainBundledPlatformPackages, ...MainExternalEsmPlatformPackages]),
]

// Desktop 自有源码边界；Platform 包及子路径不在这里手抄，由 package.json#exports
// 生成。即使公共子路径与 dist 物理目录不同形，开发链也会跟随包 owner 的权威导出表，
// 不再积累单项别名。
const DesktopSourceAliases = {
  '@velaros/ipc': './packages/ipc/src',
  '@shared': './src/shared',
}

const ElectronStopTimeoutMs = 5_000
const ElectronKillTimeoutMs = 1_000
const ElectronExitPollMs = 50
const DevFastElectronPidFile = join(process.cwd(), 'node_modules/.cache/velaros-dev/electron.pid')
const RendererDependencyFingerprintFile = 'renderer-platform-packages.sha256'
const DesktopIncrementalBuildLock = '.velaros/workspace/desktop-build-incremental.lock'
// Platform 仓仍拥有自己的构建锁布局；Desktop 只观察，不替它迁移。
const PlatformPackageBuildLock = '.velaros/workspace/package-build.lock'

function parseArgs(argv) {
  const options = {
    electronArgs: [],
    mode: 'development',
    root: process.cwd(),
    autoRestartElectron: isEnabledEnv(process.env.VELAROS_DEV_AUTO_RESTART_MAIN),
    sourcemap: isEnabledEnv(process.env.VELAROS_DEV_SOURCEMAP),
    watchElectron: true,
  }

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]

    if (arg === '--') {
      options.electronArgs.push(...argv.slice(index + 1))
      break
    }

    if (arg === '--build-only') {
      options.buildOnly = true
      continue
    }

    if (arg === '--auto-restart-main') {
      options.autoRestartElectron = true
      continue
    }

    if (arg === '--no-auto-restart-main') {
      options.autoRestartElectron = false
      continue
    }

    if (arg === '--watch' || arg === '-w') {
      options.watchElectron = true
      continue
    }

    if (arg === '--no-main-watch') {
      options.watchElectron = false
      continue
    }

    if (arg === '--sourcemap') {
      options.sourcemap = true
      continue
    }

    if (arg === '--clearScreen') {
      options.clearScreen = true
      continue
    }

    if (arg === '--ignoreConfigWarning') {
      options.ignoreConfigWarning = true
      continue
    }

    if (arg === '--noSandbox') {
      process.env.NO_SANDBOX = '1'
      continue
    }

    const valueOption = parseValueOption(argv, index, arg)
    if (valueOption) {
      index = valueOption.nextIndex
      applyValueOption(options, valueOption.name, valueOption.value)
      continue
    }

    if (arg.startsWith('-')) throw new Error(`未知开发参数：${arg}`)

    options.root = resolve(arg)
  }

  return options
}

function parseValueOption(argv, index, arg) {
  const equalIndex = arg.indexOf('=')
  if (arg.startsWith('--') && equalIndex !== -1)
    return {
      name: arg.slice(2, equalIndex),
      nextIndex: index,
      value: arg.slice(equalIndex + 1),
    }

  const longOptions = new Set([
    'config',
    'entry',
    'inspect',
    'inspectBrk',
    'logLevel',
    'mode',
    'outDir',
    'remoteDebuggingPort',
  ])

  if (arg.startsWith('--') && longOptions.has(arg.slice(2))) {
    const name = arg.slice(2)
    const next = argv[index + 1]
    const hasValue = next !== undefined && !next.startsWith('-')
    return {
      name,
      nextIndex: hasValue ? index + 1 : index,
      value: hasValue ? next : true,
    }
  }

  const shortOptions = {
    '-c': 'config',
    '-l': 'logLevel',
    '-m': 'mode',
  }
  const shortName = shortOptions[arg]
  if (shortName)
    return {
      name: shortName,
      nextIndex: index + 1,
      value: argv[index + 1],
    }

  return undefined
}

function applyValueOption(options, name, value) {
  if (value === undefined) {
    throw new Error(`开发参数 --${name} 缺少值`)
  }

  switch (name) {
    case 'clearScreen':
      options.clearScreen = parseBooleanOption(value)
      break
    case 'config':
      options.configFile = String(value)
      break
    case 'entry':
      process.env.ELECTRON_ENTRY = String(value)
      break
    case 'ignoreConfigWarning':
      options.ignoreConfigWarning = parseBooleanOption(value)
      break
    case 'inspect':
      process.env.V8_INSPECTOR_PORT = value === true ? '5858' : String(value)
      break
    case 'inspectBrk':
      process.env.V8_INSPECTOR_BRK_PORT = value === true ? '5858' : String(value)
      break
    case 'logLevel':
      options.logLevel = String(value)
      break
    case 'mode':
      options.mode = String(value)
      break
    case 'outDir':
      options.outDir = String(value)
      break
    case 'remoteDebuggingPort':
      process.env.REMOTE_DEBUGGING_PORT = String(value)
      break
    case 'sourcemap':
      options.sourcemap = parseBooleanOption(value)
      break
    default:
      throw new Error(`未知开发参数：--${name}`)
  }
}

function parseBooleanOption(value) {
  if (value === true) return true
  if (value === false) return false
  const normalized = String(value).toLowerCase()
  return normalized !== 'false' && normalized !== '0'
}

function isEnabledEnv(value) {
  return value === '1' || value?.toLowerCase() === 'true'
}

function resolveImportExportTarget(target) {
  if (typeof target === 'string') return target
  if (Array.isArray(target)) {
    for (const candidate of target) {
      const resolved = resolveImportExportTarget(candidate)
      if (resolved) return resolved
    }
    return undefined
  }
  if (!target || typeof target !== 'object') return undefined

  for (const condition of ['import', 'node', 'default']) {
    const resolved = resolveImportExportTarget(target[condition])
    if (resolved) return resolved
  }
  return undefined
}

function createPackageExportAliases(root, packageName) {
  const packageRoot = resolve(root, 'node_modules', packageName)
  const packageManifest = require(resolve(packageRoot, 'package.json'))
  const packageExports = packageManifest.exports
  if (!packageExports || typeof packageExports !== 'object') return []

  return Object.entries(packageExports).flatMap(([subpath, target]) => {
    if (subpath === '.' || !subpath.startsWith('./') || subpath.includes('*')) return []
    const importTarget = resolveImportExportTarget(target)
    if (!importTarget?.startsWith('./')) return []
    return [[`${packageName}/${subpath.slice(2)}`, resolve(packageRoot, importTarget)]]
  })
}

/**
 * 内联包名单 + 各包权威 exports → esbuild 别名表。
 *
 * 顺带把「名单跟着 package.json 长」咬成机械闸：名单里出现一个已经不是本仓依赖的包就当场抛。
 * 判据是这条表曾留下过已删除包的幽灵条目（判据全文见名单上方注释）——别名指向空路径
 * 时 esbuild 不会报错，它只是安静地不匹配，于是「少打一个包」和「一切正常」长得一模一样。
 * 反方向（package.json 有、名单没有）**刻意不判**：那是 renderer 专属包与工具链包的正常状态。
 */
function createAliasMap(root) {
  const manifest = require(resolve(root, 'package.json'))
  const declared = new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.devDependencies ?? {}),
  ])
  const stale = MainPlatformPackages.filter((name) => !declared.has(name))
  if (stale.length > 0) {
    throw new Error(
      `devFast 主进程内联包名单与 package.json 脱节：${stale.join('、')} 已不是本仓依赖。` +
        '删掉这些条目，或换成改名后的新包名；' +
        'electron.vite.config.ts 的 externalizeDeps.exclude 通常要同批改。'
    )
  }

  return Object.fromEntries(
    [
      ...MainBundledPlatformPackages.flatMap((name) => createPackageExportAliases(root, name)),
      ...Object.entries(DesktopSourceAliases),
      ...MainBundledPlatformPackages.map((name) => [name, `./node_modules/${name}/dist`]),
    ].map(([key, value]) => [key, resolve(root, value)])
  )
}

function createElectronChangeRoots(root) {
  const changeRoots = new Set([
    resolve(root, 'src/main'),
    resolve(root, 'src/preload'),
    resolve(root, 'src/shared'),
    ...Object.values(DesktopSourceAliases).map((path) => resolve(root, path)),
  ])

  for (const name of MainPlatformPackages) {
    const packageRoot = resolve(root, 'node_modules', name)
    const realRoot = resolvePackageRealRoot(packageRoot)
    // 启动时捕获既有产物根；后续 clean 期间的暂缺不能让 modules 事件失去归属。
    for (const output of packageOutputDirectories({ realRoot })) {
      addPathIdentity(changeRoots, resolve(packageRoot, output))
      addPathIdentity(changeRoots, resolve(realRoot, output))
    }
  }

  return [...changeRoots]
}

function createElectronWatchRoots(root) {
  const watchRoots = new Set([
    resolve(root, 'src/main'),
    resolve(root, 'src/preload'),
    resolve(root, 'src/shared'),
    ...Object.values(DesktopSourceAliases).map((path) => resolve(root, path)),
  ])

  for (const name of MainPlatformPackages) {
    const packageRoot = resolve(root, 'node_modules', name)
    // package build 会先清空 dist 再重建；直接 watch dist 会在删除后丢失 watch 根。
    // 本地链接又会让事件路径落到 sibling checkout 的 realpath，而非 node_modules
    // 的逻辑路径。因此观察稳定包根的两种身份，再由 change filter 接收已捕获的产物根事件。
    addPathIdentity(watchRoots, packageRoot)
    addPathIdentity(watchRoots, resolvePackageRealRoot(packageRoot))
  }

  return [...watchRoots]
}

function resolvePackageRealRoot(packageRoot) {
  try {
    return realpathSync(packageRoot)
  } catch {
    return resolve(packageRoot)
  }
}

function addPathIdentity(paths, path) {
  paths.add(resolve(path))
  try {
    paths.add(realpathSync(path))
  } catch {
    // dist 在 clean/build 窗口内可以暂时不存在；稳定 package realpath 由调用方补齐。
  }
}

function createElectronChangeFilter(root) {
  const changeRoots = createElectronChangeRoots(root).map((changeRoot) => resolve(changeRoot))

  return (filePath) => {
    const resolvedFilePath = resolve(root, filePath)
    return changeRoots.some((changeRoot) => isPathInside(resolvedFilePath, changeRoot))
  }
}

function createElectronBuildLockPaths(root) {
  const lockPaths = new Set([resolve(root, DesktopIncrementalBuildLock)])

  for (const name of MainPlatformPackages) {
    const packageRoot = resolve(root, 'node_modules', name)
    const realPackageRoot = resolvePackageRealRoot(packageRoot)
    lockPaths.add(resolve(realPackageRoot, '../..', PlatformPackageBuildLock))
  }

  return [...lockPaths]
}

function createAssetPlugin(outDir) {
  return {
    name: 'velaros-asset-path',
    setup(build) {
      build.onResolve({ filter: /\?asset$/ }, (args) => ({
        namespace: 'asset-file',
        path: resolve(args.resolveDir, args.path.slice(0, -'?asset'.length)),
      }))

      build.onLoad({ filter: /.*/, namespace: 'asset-file' }, async (args) => {
        const bytes = await readFile(args.path)
        const hash = createHash('sha256').update(bytes).digest('base64url').slice(0, 8)
        const assetName = `${basename(args.path, extname(args.path))}-${hash}${extname(args.path)}`
        const assetRelativePath = join('chunks', assetName)
        const assetOutputPath = join(outDir, 'main', assetRelativePath)
        await mkdir(dirname(assetOutputPath), { recursive: true })
        await writeFile(assetOutputPath, bytes)

        const runtimeRelativePath = `.${sep}${assetRelativePath}`.split(sep).join('/')
        return {
          contents: [
            "import { fileURLToPath } from 'node:url'",
            `export default fileURLToPath(new URL(${JSON.stringify(runtimeRelativePath)}, import.meta.url))`,
          ].join('\n'),
          loader: 'js',
        }
      })
    },
  }
}

/** 与 electron-vite 共用独立 ESM 入口语义：子进程取路径，线程取 Worker 工厂。 */
function createModulePathPlugin(common, outDir) {
  return {
    name: 'velaros-module-path',
    setup(build) {
      build.onResolve({ filter: /\?(modulePath|nodeWorker)$/ }, async (args) => {
        const [entry, query] = args.path.split('?')
        const resolved = await build.resolve(entry, {
          resolveDir: args.resolveDir,
          kind: args.kind,
        })
        if (resolved.errors.length) return { errors: resolved.errors }
        return {
          namespace: 'process-entry',
          path: resolved.path,
          pluginData: { worker: query === 'nodeWorker' },
        }
      })
      build.onLoad({ filter: /.*/, namespace: 'process-entry' }, async (args) => {
        const hash = createHash('sha256').update(args.path).digest('hex').slice(0, 8)
        const file = `${basename(args.path, extname(args.path))}-${hash}.mjs`
        await esbuild({
          ...common,
          format: 'esm',
          entryPoints: [args.path],
          outfile: join(outDir, 'main', file),
        })
        return {
          contents: args.pluginData.worker
            ? [
                "import { Worker } from 'node:worker_threads'",
                `export default options => new Worker(new URL(${JSON.stringify(`./${file}`)}, import.meta.url), options)`,
              ].join('\n')
            : [
                "import { fileURLToPath } from 'node:url'",
                `export default fileURLToPath(new URL(${JSON.stringify(`./${file}`)}, import.meta.url))`,
              ].join('\n'),
          loader: 'js',
          watchFiles: [args.path],
        }
      })
    },
  }
}

async function buildElectronEntrypoints(options) {
  const root = options.root
  const outDir = options.outDir
    ? resolve(root, options.outDir)
    : resolveGeneratedPath(root, 'electron')
  const alias = createAliasMap(root)
  const common = {
    absWorkingDir: root,
    alias,
    bundle: true,
    conditions: ['node'],
    format: 'cjs',
    legalComments: 'none',
    logLevel: 'warning',
    packages: 'external',
    platform: 'node',
    sourcemap: options.sourcemap,
    sourcesContent: false,
    target: 'node22',
    tsconfig: resolve(root, 'tsconfig/node.json'),
  }

  await Promise.all([
    rm(join(outDir, 'main'), { recursive: true, force: true }),
    rm(join(outDir, 'preload'), { recursive: true, force: true }),
  ])

  const startedAt = performance.now()
  await Promise.all([
    esbuild({
      ...common,
      format: 'esm',
      entryPoints: ['src/main/index.ts'],
      outfile: join(outDir, 'main/index.mjs'),
      plugins: [createAssetPlugin(outDir), createModulePathPlugin(common, outDir)],
    }),
    esbuild({
      ...common,
      // 沙箱 preload 不能 require npm 包；与生产入口一致，只外置 Electron。
      packages: 'bundle',
      external: ['electron'],
      entryPoints: ['src/preload/index.ts'],
      outfile: join(outDir, 'preload/index.js'),
      logOverride: {
        'empty-import-meta': 'silent',
      },
    }),
  ])

  return Math.round(performance.now() - startedAt)
}

function toInlineConfig(options) {
  return {
    root: options.root,
    mode: options.mode,
    configFile: options.configFile,
    logLevel: options.logLevel,
    clearScreen: options.clearScreen,
    ignoreConfigWarning: options.ignoreConfigWarning,
    build: {
      sourcemap: options.sourcemap,
      outDir: options.outDir,
    },
  }
}

function resolveRendererHost(host) {
  if (host === true || host === '0.0.0.0' || host === '::') return 'localhost'
  return host || 'localhost'
}

function getElectronArgs() {
  const args = []
  if (process.env.REMOTE_DEBUGGING_PORT) {
    args.push(`--remote-debugging-port=${process.env.REMOTE_DEBUGGING_PORT}`)
  }
  if (process.env.V8_INSPECTOR_PORT) {
    args.push(`--inspect=${process.env.V8_INSPECTOR_PORT}`)
  }
  if (process.env.V8_INSPECTOR_BRK_PORT) {
    args.push(`--inspect-brk=${process.env.V8_INSPECTOR_BRK_PORT}`)
  }
  if (process.env.NO_SANDBOX === '1') {
    args.push('--no-sandbox')
  }
  return args
}

async function cleanupStaleElectronProcessGroup() {
  let rawPid
  try {
    rawPid = await readFile(DevFastElectronPidFile, 'utf8')
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      console.warn(`failed to read stale Electron pid file: ${error.message}`)
    }
    return
  }

  await rm(DevFastElectronPidFile, { force: true })

  const pid = Number.parseInt(rawPid.trim(), 10)
  if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return

  terminateStaleElectronProcess(pid)
  const deadline = Date.now() + ElectronStopTimeoutMs
  while (Date.now() < deadline) {
    try {
      process.kill(pid, 0)
    } catch (error) {
      if (error?.code === 'ESRCH') break
      throw error
    }
    await delay(ElectronExitPollMs)
  }
  killStaleElectronProcessGroup(pid)
}

export function terminateStaleElectronProcess(pid) {
  try {
    // 主进程负责 beforeunload 和存储收尾；整组 SIGTERM 会提前杀掉 renderer。
    process.kill(pid, 'SIGTERM')
  } catch (error) {
    if (error?.code !== 'ESRCH') {
      console.warn(`failed to SIGTERM stale Electron process ${pid}: ${error.message}`)
    }
  }
}

function killStaleElectronProcessGroup(pid) {
  if (process.platform !== 'win32') {
    try {
      process.kill(-pid, 'SIGKILL')
      return
    } catch (error) {
      if (error?.code !== 'ESRCH') {
        console.warn(`failed to SIGKILL stale Electron process group ${pid}: ${error.message}`)
      }
      return
    }
  }

  try {
    process.kill(pid, 'SIGKILL')
  } catch (error) {
    if (error?.code !== 'ESRCH') {
      console.warn(`failed to SIGKILL stale Electron process ${pid}: ${error.message}`)
    }
  }
}

async function rememberElectronProcess(child) {
  if (!child.pid) return

  await mkdir(dirname(DevFastElectronPidFile), { recursive: true })
  await writeFile(DevFastElectronPidFile, String(child.pid), 'utf8')
}

async function forgetElectronProcess(child) {
  if (!child.pid) return

  let rawPid
  try {
    rawPid = await readFile(DevFastElectronPidFile, 'utf8')
  } catch (error) {
    if (error?.code !== 'ENOENT') {
      console.warn(`failed to read Electron pid file before cleanup: ${error.message}`)
    }
    return
  }

  if (rawPid.trim() === String(child.pid)) {
    await rm(DevFastElectronPidFile, { force: true })
  }
}

async function startElectron(root, electronArgs, onClose) {
  const electronPath = require('electron')
  const entry = process.env.ELECTRON_ENTRY || '.'
  const child = spawn(electronPath, [entry, ...getElectronArgs(), ...electronArgs], {
    cwd: root,
    detached: process.platform !== 'win32',
    stdio: 'inherit',
  })

  await new Promise((resolveStarted, rejectStarted) => {
    const onSpawn = () => {
      child.removeListener('error', onError)
      child.on('error', (error) => {
        console.error(`Electron process error:\n${error.stack ?? error.message}`)
      })
      resolveStarted()
    }
    const onError = (error) => {
      child.removeListener('spawn', onSpawn)
      rejectStarted(error)
    }
    child.once('spawn', onSpawn)
    child.once('error', onError)
  })

  void rememberElectronProcess(child).catch((error) => {
    console.warn(`failed to persist Electron pid: ${error.message}`)
  })

  child.on('close', (code) => {
    void forgetElectronProcess(child).catch((error) => {
      console.warn(`failed to cleanup Electron pid: ${error.message}`)
    })
    onClose?.(code)
  })

  return child
}

function assertElectronStopped(child) {
  if (child?.exitCode === null && child.signalCode === null)
    throw new Error('Electron is still running after the shutdown budget.')
}

export async function stopElectron(child) {
  if (!child) return

  const isRunning = child.exitCode === null && child.signalCode === null
  const closePromise = isRunning
    ? new Promise((resolveClose) => child.once('close', resolveClose))
    : undefined

  if (closePromise) {
    child.kill('SIGTERM')
    await Promise.race([closePromise, delay(ElectronStopTimeoutMs)])
  }

  // 正常退出后回收残余子进程，超时则强制回收；renderer 在正常关窗阶段保持存活。
  signalElectronProcessGroup(child, 'SIGKILL')
  if (child.exitCode === null && child.signalCode === null) {
    await Promise.race([closePromise ?? Promise.resolve(), delay(ElectronKillTimeoutMs)])
  }
}

function signalElectronProcessGroup(child, signal) {
  if (!child.pid) return

  if (process.platform !== 'win32') {
    try {
      process.kill(-child.pid, signal)
      return
    } catch (error) {
      if (error?.code !== 'ESRCH') {
        throw error
      }
    }
  }

  if (child.exitCode === null && child.signalCode === null) {
    child.kill(signal)
  }
}

function delay(ms) {
  return new Promise((resolveDelay) => setTimeout(resolveDelay, ms))
}

async function prepareRendererDependencyCache(root, logger) {
  const fingerprint = await installedVelarosPackageDistFingerprint(root)
  const stateDirectory = join(root, 'node_modules/.cache/velaros-dev')
  const statePath = join(stateDirectory, RendererDependencyFingerprintFile)
  const previous = await readFile(statePath, 'utf8').catch(() => '')
  if (previous.trim() === fingerprint) return

  // renderer 独占 build/cache 下的预构建缓存。Platform dist 被本地覆盖后，继续复用
  // 旧 optimized deps 会让源码、installed dist 与窗口里真正运行的代码互相矛盾。
  await rm(resolveGeneratedPath(root, 'buildCache', 'renderer-vite'), {
    recursive: true,
    force: true,
  })
  await mkdir(stateDirectory, { recursive: true })
  await writeFile(statePath, `${fingerprint}\n`)
  logger.info('renderer dependency cache refreshed after Platform package changes')
}

async function startRendererAndElectron(options) {
  process.env.NODE_ENV_ELECTRON_VITE = 'development'
  if (options.electronArgs.length) {
    process.env.ELECTRON_CLI_ARGS = JSON.stringify(options.electronArgs)
  }

  const resolved = await resolveConfig(toInlineConfig(options), 'serve', options.mode)
  const rendererConfig = resolved.config?.renderer
  if (!rendererConfig) {
    throw new Error('electron.vite.config.ts must define renderer config for dev.')
  }

  const snapshot = await createRendererPackageSnapshot(options.root)
  let server
  let child
  let isClosing = false
  let isRestarting = false
  let closePromise
  let restartChain = Promise.resolve()
  let stopWatching
  const close = () => {
    if (closePromise) return closePromise
    isClosing = true
    closePromise = (async () => {
      const failures = []
      try {
        await stopWatching?.()
      } catch (error) {
        failures.push(error)
        server.config.logger.error(error.stack ?? error.message)
      }
      // 先封闭重启准入，再收取已准入的操作，最终 child 才不会在清理之后复活。
      await restartChain
      try {
        await stopElectron(child)
        assertElectronStopped(child)
      } catch (error) {
        // 主进程仍在保存时不能撤走 renderer 的服务与文件；下一次明确关闭可再尝试。
        if (child?.exitCode === null && child.signalCode === null) {
          closePromise = undefined
          throw error
        }
        failures.push(error)
      }
      // 进程已关闭或尚未创建；服务清理失败不能再遗失快照的归还。
      for (const release of [() => server?.close(), snapshot.dispose]) {
        try {
          await release()
        } catch (error) {
          failures.push(error)
        }
      }
      if (failures.length)
        throw new AggregateError(
          failures,
          `fast dev cleanup failed: ${failures.map((error) => error.message).join('; ')}`
        )
    })()
    return closePromise
  }
  const exitAfterClose = (code) => {
    const operation = close()
    void operation.then(
      () => process.exit(process.exitCode || code),
      (error) => {
        server.config.logger.error(error.stack ?? error.message)
        process.exitCode = 1
        if (closePromise === operation) process.exit(1)
      }
    )
  }
  const onElectronClose = (code) => {
    if (!closePromise && !isRestarting) exitAfterClose(code ?? 0)
  }
  const registerExitHandlers = () => {
    process.on('SIGINT', () => exitAfterClose(0))
    process.on('SIGTERM', () => exitAfterClose(0))
  }
  let pendingRestart = false
  const electronRuntime = {
    assertOpen: () => {
      if (isClosing) throw new Error('开发环境正在关闭，不能重启 Electron。')
    },
    getChild: () => child,
    setChild: (nextChild) => {
      child = nextChild
    },
    setRestarting: (value) => {
      isRestarting = value
    },
    markPendingRestart: () => {
      pendingRestart = true
    },
    hasPendingRestart: () => pendingRestart,
    restart: () => {
      pendingRestart = false
      const operation = restartChain.then(() => restartElectron(options, server, electronRuntime))
      // 操作失败仍交给原调用者；这里只收束串行尾链，让下一次明确请求可以继续。
      restartChain = operation.catch(() => undefined)
      return operation
    },
    onElectronClose,
  }
  try {
    rendererConfig.resolve ??= {}
    const configuredAliases = rendererConfig.resolve.alias ?? []
    const aliases = Array.isArray(configuredAliases)
      ? configuredAliases
      : Object.entries(configuredAliases).map(([find, replacement]) => ({ find, replacement }))
    rendererConfig.resolve.alias = [...snapshot.aliases, ...aliases]
    server = await createServer(rendererConfig)
    await server.listen()
    const serverConfig = server.config.server
    const protocol = serverConfig.https ? 'https:' : 'http:'
    const host = resolveRendererHost(serverConfig.host)
    const port = serverConfig.port
    process.env.ELECTRON_RENDERER_URL = `${protocol}//${host}:${port}`

    server.config.logger.info('dev server running for the electron renderer process at:\n')
    server.printUrls()
    child = await startElectron(options.root, options.electronArgs, onElectronClose)
    server.config.logger.info('\nstarting electron app...\n')

    if (options.watchElectron) {
      stopWatching = watchElectronEntrypoints(options, server, electronRuntime)
      setupManualElectronRestart(options, server, electronRuntime)
    }

    registerExitHandlers()
  } catch (error) {
    const closing = close()
    try {
      await closing
    } catch (cleanupError) {
      const failure = new AggregateError(
        [error, cleanupError],
        `fast dev startup failed: ${error.message}; ${cleanupError.message}`
      )
      if (closePromise !== closing) {
        server.config.logger.error(failure.stack ?? failure.message)
        process.exitCode = 1
        registerExitHandlers()
        return
      }
      throw failure
    }
    throw error
  }
}

function watchElectronEntrypoints(options, server, electronRuntime) {
  const shouldRebuild = createElectronChangeFilter(options.root)
  const watchRoots = new Set(createElectronWatchRoots(options.root).map(resolvePackageRealRoot))
  const buildLockPaths = createElectronBuildLockPaths(options.root)
  const watchers = []

  let timer
  let rebuildChain = Promise.resolve()
  let closed = false

  const flushRebuild = () => {
    clearTimeout(timer)
    if (closed) return
    if (buildLockPaths.some((lockPath) => existsSync(lockPath))) {
      timer = setTimeout(flushRebuild, 250)
      return
    }

    rebuildChain = rebuildChain.then(() =>
      rebuildElectronEntrypointsAfterChange(options, server, electronRuntime)
    )
  }

  const scheduleRebuild = (filePath) => {
    if (closed || (filePath && !shouldRebuild(filePath))) return

    clearTimeout(timer)
    timer = setTimeout(flushRebuild, 250)
  }

  const releaseWatchers = () => {
    closed = true
    clearTimeout(timer)
    const failures = []
    for (const watcher of watchers) {
      try {
        watcher.close()
      } catch (error) {
        failures.push(error)
      }
    }
    return failures
  }
  try {
    // renderer 的 HMR 为固定快照忽略 linked 产物；Main 持有自己的观察器，不共享该策略。
    for (const root of watchRoots) {
      const watcher = watch(root, { recursive: true }, (_event, filename) => {
        // 没有 filename 时仍属于已选 Main 根，保守重建；不把未知事件当作没有改动。
        scheduleRebuild(filename === null ? undefined : resolve(root, filename))
      })
      watchers.push(watcher)
      watcher.on('error', (error) => {
        server.config.logger.error(`Main build watcher failed at ${root}: ${error.message}`)
      })
    }
  } catch (error) {
    const failures = releaseWatchers()
    if (failures.length)
      throw new AggregateError([error, ...failures], 'Main build watcher setup and cleanup failed')
    throw error
  }
  return async () => {
    const failures = releaseWatchers()
    await rebuildChain
    if (failures.length) throw new AggregateError(failures, 'Main build watchers could not close')
  }
}

function setupManualElectronRestart(options, server, electronRuntime) {
  if (!process.stdin.isTTY) return

  server.config.logger.info(
    'main/preload changes rebuild without killing the app; type "r" + Enter to restart Electron.\n'
  )
  let manualRestartChain = Promise.resolve()
  process.stdin.setEncoding('utf8')
  process.stdin.resume()
  process.stdin.on('data', (chunk) => {
    const command = chunk.trim().toLowerCase()
    if (command !== 'r' && command !== 'rs' && command !== 'restart') return

    manualRestartChain = manualRestartChain
      .catch(() => undefined)
      .then(async () => {
        const elapsedMs = await buildElectronEntrypoints(options)
        server.config.logger.info(
          `electron main/preload refreshed before restart in ${elapsedMs}ms`
        )
        await electronRuntime.restart()
      })
      .catch((error) => {
        server.config.logger.error(
          `error refreshing electron main/preload before restart:\n${error.stack ?? error.message}`
        )
      })
  })
}

async function rebuildElectronEntrypointsAfterChange(options, server, electronRuntime) {
  try {
    const elapsedMs = await buildElectronEntrypoints(options)
    server.config.logger.info(`electron main/preload rebuilt with esbuild in ${elapsedMs}ms`)
    if (options.autoRestartElectron) {
      await electronRuntime.restart()
      return
    }

    electronRuntime.markPendingRestart()
    server.config.logger.info('restart pending; type "r" + Enter to restart Electron.\n')
  } catch (error) {
    server.config.logger.error(
      `error rebuilding electron main/preload:\n${error.stack ?? error.message}`
    )
  }
}

async function restartElectron(options, server, electronRuntime) {
  try {
    electronRuntime.assertOpen()
    electronRuntime.setRestarting(true)
    const child = electronRuntime.getChild()
    await stopElectron(child)
    assertElectronStopped(child)
    electronRuntime.assertOpen()
    electronRuntime.setChild(
      await startElectron(options.root, options.electronArgs, electronRuntime.onElectronClose)
    )
    server.config.logger.info('restarting electron app...\n')
  } finally {
    electronRuntime.setRestarting(false)
  }
}

async function main() {
  const argv = process.argv.slice(2)
  const options = parseArgs(argv)

  const logger = createLogger(options.logLevel)
  logger.info(`dev launcher loaded in ${Math.round(process.uptime() * 1000)}ms`)
  assertInstalledVelarosPackageVersions(options.root)
  const elapsedMs = await buildElectronEntrypoints(options)
  logger.info(`electron main/preload built with esbuild in ${elapsedMs}ms`)

  if (options.buildOnly) return
  await prepareStandardPython(options.root, true)

  await cleanupStaleElectronProcessGroup()
  const dependencyCheckStartedAt = performance.now()
  await prepareRendererDependencyCache(options.root, logger)
  logger.info(
    `renderer dependency cache checked in ${Math.round(performance.now() - dependencyCheckStartedAt)}ms`
  )
  await startRendererAndElectron(options)
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    createLogger().error(`error during fast dev startup:\n${error.stack ?? error.message}`)
    process.exit(1)
  })
}
