#!/usr/bin/env node
// 用途：启动 VelarOS Electron 快速开发环境和 main 进程构建链。

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, realpathSync, watch as watchFileSystem } from 'node:fs'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

import { resolveConfig } from 'electron-vite'
import { build as esbuild } from 'esbuild'
import { createLogger, createServer } from 'vite'

import {
  packageChatGptPluginForDev,
  resolveChatGptPluginHotReloadSource,
  chatGptPluginHotReloadEnabled,
} from './chatGptPluginHotReload.mjs'
import {
  assertInstalledVelarosPackageVersions,
  installedVelarosPackageDistFingerprint,
  isPathInside,
  linkedPackageDistFingerprint,
  linkedPackageExportsReady,
  listLinkedVelarosPackageRoots,
} from '../build/linkedWorkspacePackages.mjs'
import {
  DesktopBuildTimeModCompositionEnv,
  resolveDesktopBuildTimeModComposition,
} from '../build/desktopBuildTimeModComposition.mjs'
import { resolveGeneratedPath } from '../generatedPaths.mjs'

const require = createRequire(import.meta.url)

// 独立包统一从当前仓 node_modules 的 GitHub Packages dist 打进 Electron ESM 主进程；
// 开发与生产使用同一种来源，不要求也不探测固定的兄弟仓目录结构。
//
// ## 这份名单是什么、不是什么（2026-08 定案，动它之前读完）
// 它**不是**「全部 @velaros 依赖」，是「**Electron 主进程内联打包**的那一份」——esbuild 那边
// `packages: 'external'`，所以一个包只有出现在这张别名表里才会被打进主进程 bundle，同时它的
// dist 目录才会进 `createElectronWatchRoots` 的重启监听面。renderer 专属包（ui /
// html-artifacts）与工具链包（cli / agent-lab / arch-guard）刻意不在其中：前者打进主进程没有
// 意义，后者进了监听面只会让主进程被不相干的改动反复重启。所以这里**不能**无脑等于
// `package.json` 的依赖集，只能是它的一个子集。
//
// ## 但它必须跟着单源长：脱节要机械红，不许静默
// 这张表曾因手抄而在包改名后留下失效条目。现在通过
// 「名单 ⊆ package.json 声明的依赖」的 fail-fast 保证它跟随真实依赖：再有一次改名，
// `bun run dev` 当场抛，而不是安静地少打一个包。
//
// 生产 electron-vite 与快速开发 esbuild 共读一份名单，避免跨构建器漂移。
const MainBundledPlatformPackages = require('../build/mainBundledPlatformPackages.json')
// 原生 ESM Runtime 保留包内 worker / WASM / 模板路径，变更后同样重启主进程。
const MainExternalEsmPlatformPackages = require('../build/mainExternalEsmPlatformPackages.json')

// Desktop 自有源码边界；Platform 包及子路径不在这里手抄，由 package.json#exports
// 生成。即使公共子路径与 dist 物理目录不同形，开发链也会跟随包 owner 的权威导出表，
// 不再积累单项别名。
const DesktopSourceAliases = {
  '@velaros/ipc': './packages/ipc/src',
  '@shared': './src/shared',
}

const ElectronStopTimeoutMs = 5_000
const ElectronKillTimeoutMs = 1_000
const DevFastElectronPidFile = join(process.cwd(), 'node_modules/.cache/velaros-dev/electron.pid')
const RendererDependencyFingerprintFile = 'renderer-platform-packages.sha256'
const DesktopIncrementalBuildLock = '.velaros/workspace/desktop-build-incremental.lock'
// Platform 仓仍拥有自己的构建锁布局；Desktop 只观察，不替它迁移。
const PlatformPackageBuildLock = '.velaros/workspace/package-build.lock'
const LinkedPackageBuildPollMs = 250
const LinkedPackageBuildStableMs = 1_500
const LinkedPackageBuildReadyTimeoutMs = 30_000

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

    if (arg === '--bind-data-component') {
      process.env.VELAROS_DEV_BIND_DATA_COMPONENT = '1'
      continue
    }

    if (arg === '--no-bind-data-component') {
      delete process.env.VELAROS_DEV_BIND_DATA_COMPONENT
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
  const stale = [...MainBundledPlatformPackages, ...MainExternalEsmPlatformPackages].filter(
    (name) => !declared.has(name)
  )
  if (stale.length > 0) {
    throw new Error(
      `devFast 主进程内联包名单与 package.json 脱节：${stale.join('、')} 已不是本仓依赖。` +
        '删掉这些条目，或按 docs/ecosystem-repo-topology.md §2 的并仓改名表换成新包名；' +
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

function resolveBuildTimeModComposition(root) {
  return resolveDesktopBuildTimeModComposition(process.env[DesktopBuildTimeModCompositionEnv], root)
}

function addBuildTimeModCompositionRoots(paths, composition) {
  if (!composition) return

  paths.add(composition.configPath)
  for (const sourceRoot of composition.sourceRoots) addPathIdentity(paths, sourceRoot)
}

function createElectronChangeRoots(root) {
  const changeRoots = new Set([
    resolve(root, 'src/main'),
    resolve(root, 'src/preload'),
    resolve(root, 'src/shared'),
    ...Object.values(DesktopSourceAliases).map((path) => resolve(root, path)),
  ])

  for (const name of MainBundledPlatformPackages) {
    const packageRoot = resolve(root, 'node_modules', name)
    addPathIdentity(changeRoots, resolve(packageRoot, 'dist'))
    addPathIdentity(changeRoots, resolvePackageRealRoot(packageRoot, 'dist'))
  }

  addBuildTimeModCompositionRoots(changeRoots, resolveBuildTimeModComposition(root))

  return [...changeRoots]
}

function createElectronWatchRoots(root) {
  const watchRoots = new Set([
    resolve(root, 'src/main'),
    resolve(root, 'src/preload'),
    resolve(root, 'src/shared'),
    ...Object.values(DesktopSourceAliases).map((path) => resolve(root, path)),
  ])

  for (const name of MainBundledPlatformPackages) {
    const packageRoot = resolve(root, 'node_modules', name)
    // package build 会先清空 dist 再重建；直接 watch dist 会在删除后丢失 watch 根。
    // 本地链接又会让事件路径落到 sibling checkout 的 realpath，而非 node_modules
    // 的逻辑路径。因此同时观察稳定包根的两种身份，再由 change filter 只接收 dist 事件。
    addPathIdentity(watchRoots, packageRoot)
    addPathIdentity(watchRoots, resolvePackageRealRoot(packageRoot))
  }

  addBuildTimeModCompositionRoots(watchRoots, resolveBuildTimeModComposition(root))

  return [...watchRoots]
}

function resolvePackageRealRoot(packageRoot, suffix = '') {
  try {
    return resolve(realpathSync(packageRoot), suffix)
  } catch {
    return resolve(packageRoot, suffix)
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
    return changeRoots.some(
      (changeRoot) =>
        resolvedFilePath === changeRoot || resolvedFilePath.startsWith(changeRoot + sep)
    )
  }
}

function createElectronBuildLockPaths(root) {
  const lockPaths = new Set([resolve(root, DesktopIncrementalBuildLock)])

  for (const name of [...MainBundledPlatformPackages, ...MainExternalEsmPlatformPackages]) {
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

/** 与 electron-vite 的 ?modulePath 约定一致，编译独立 ESM 子进程入口。 */
function createModulePathPlugin(common, outDir) {
  return {
    name: 'velaros-module-path',
    setup(build) {
      build.onResolve({ filter: /\?modulePath$/ }, (args) => ({
        namespace: 'process-entry',
        path: resolve(args.resolveDir, args.path.slice(0, -'?modulePath'.length)),
      }))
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
          contents: [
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

function parsePackageSpecifier(specifier) {
  if (
    !specifier ||
    specifier.startsWith('.') ||
    specifier.startsWith('/') ||
    specifier.includes(':')
  )
    return undefined

  const segments = specifier.split('/')
  const packageName = specifier.startsWith('@') ? segments.slice(0, 2).join('/') : segments[0]
  if (!packageName || (specifier.startsWith('@') && segments.length < 2)) return undefined

  return {
    packageName,
    subpath: segments.slice(specifier.startsWith('@') ? 2 : 1).join('/'),
  }
}

function resolveCompositionWorkspacePackage(specifier, importer, composition) {
  const parsed = parsePackageSpecifier(specifier)
  if (!parsed || !importer) return undefined
  if (!composition.sourceRoots.some((root) => isPathInside(importer, root))) return undefined

  let directory = dirname(importer)
  while (true) {
    const logicalPackageRoot = resolve(directory, 'node_modules', parsed.packageName)
    if (existsSync(logicalPackageRoot)) {
      const packageRoot = realpathSync(logicalPackageRoot)
      const belongsToComposition = composition.sourceRoots.some(
        (root) =>
          isPathInside(packageRoot, root) && !packageRoot.includes(`${sep}node_modules${sep}`)
      )
      if (!belongsToComposition) return undefined

      const manifest = require(resolve(packageRoot, 'package.json'))
      const exportKey = parsed.subpath ? `./${parsed.subpath}` : '.'
      const exportMap = manifest.exports
      const hasSubpathMap =
        exportMap &&
        typeof exportMap === 'object' &&
        !Array.isArray(exportMap) &&
        Object.keys(exportMap).some((key) => key.startsWith('.'))
      const exported = parsed.subpath || hasSubpathMap ? exportMap?.[exportKey] : exportMap
      const target =
        resolveImportExportTarget(exported) ??
        (!parsed.subpath ? (manifest.module ?? manifest.main) : undefined)
      if (typeof target !== 'string') return undefined

      const entryPath = resolve(packageRoot, target)
      return existsSync(entryPath) ? entryPath : undefined
    }

    const parent = dirname(directory)
    if (parent === directory) return undefined
    directory = parent
  }
}

function createBuildTimeModCompositionPlugin(root) {
  const composition = resolveBuildTimeModComposition(root)
  const defaultModulePath = resolve(root, 'src/composition/buildTimeMods/main.ts')

  return {
    name: 'velaros-desktop-build-time-mod-composition-main',
    setup(build) {
      build.onResolve({ filter: /^[^./]/ }, (args) => {
        if (!composition) return undefined
        const entryPath = resolveCompositionWorkspacePackage(args.path, args.importer, composition)
        return entryPath ? { path: entryPath } : undefined
      })

      build.onLoad({ filter: /[\\/]composition[\\/]buildTimeMods[\\/]main\.ts$/ }, (args) => {
        if (!composition || resolve(args.path) !== defaultModulePath) return undefined

        return {
          contents: `export * from ${JSON.stringify(composition.mainEntryPath)}`,
          loader: 'ts',
          resolveDir: root,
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
    tsconfig: resolve(root, 'tsconfig.node.json'),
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
      entryPoints: ['src/main/platform/index.ts'],
      outfile: join(outDir, 'main/index.mjs'),
      plugins: [
        createAssetPlugin(outDir),
        createModulePathPlugin(common, outDir),
        createBuildTimeModCompositionPlugin(root),
      ],
    }),
    esbuild({
      ...common,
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

  terminateStaleElectronProcessGroup(pid)
  await delay(750)
  killStaleElectronProcessGroup(pid)
}

function terminateStaleElectronProcessGroup(pid) {
  if (process.platform !== 'win32') {
    try {
      process.kill(-pid, 'SIGTERM')
      return
    } catch (error) {
      if (error?.code !== 'ESRCH') {
        console.warn(`failed to SIGTERM stale Electron process group ${pid}: ${error.message}`)
      }
      return
    }
  }

  try {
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

function startElectron(root, electronArgs, onClose) {
  const electronPath = require('electron')
  const entry = process.env.ELECTRON_ENTRY || '.'
  const child = spawn(electronPath, [entry, ...getElectronArgs(), ...electronArgs], {
    cwd: root,
    detached: process.platform !== 'win32',
    stdio: 'inherit',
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

async function stopElectron(child) {
  if (!child) return

  const isRunning = child.exitCode === null && child.signalCode === null
  const closePromise = isRunning
    ? new Promise((resolveClose) => child.once('close', resolveClose))
    : undefined

  signalElectronProcessGroup(child, 'SIGTERM')

  if (closePromise) {
    await Promise.race([closePromise, delay(ElectronStopTimeoutMs)])
  } else {
    await delay(100)
  }

  if (child.exitCode === null && child.signalCode === null) {
    signalElectronProcessGroup(child, 'SIGKILL')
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
  const fingerprint = installedVelarosPackageDistFingerprint(root)
  const stateDirectory = join(root, 'node_modules/.cache/velaros-dev')
  const statePath = join(stateDirectory, RendererDependencyFingerprintFile)
  const previous = await readFile(statePath, 'utf8').catch(() => '')
  if (previous.trim() === fingerprint) return

  // node_modules/.vite 只有可再生的 renderer 预构建产物。Platform dist 被本地覆盖后，继续复用
  // 旧 optimized deps 会让源码、installed dist 与窗口里真正运行的代码互相矛盾。
  await rm(join(root, 'node_modules/.vite'), { recursive: true, force: true })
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

  const server = await createServer(rendererConfig)
  await server.listen()
  if (chatGptPluginHotReloadEnabled(options.root)) {
    watchChatGptPluginExtension(options, server)
  }
  const serverConfig = server.config.server
  const protocol = serverConfig.https ? 'https:' : 'http:'
  const host = resolveRendererHost(serverConfig.host)
  const port = serverConfig.port
  process.env.ELECTRON_RENDERER_URL = `${protocol}//${host}:${port}`

  server.config.logger.info('dev server running for the electron renderer process at:\n')
  server.printUrls()

  let isClosing = false
  let isRestarting = false
  const onElectronClose = (code) => {
    if (isClosing || isRestarting) return
    process.exit(code ?? 0)
  }
  let child = startElectron(options.root, options.electronArgs, onElectronClose)
  let pendingRestart = false
  let restartChain = Promise.resolve()
  const electronRuntime = {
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
      restartChain = restartChain.then(() => restartElectron(options, server, electronRuntime))
      return restartChain
    },
    onElectronClose,
  }
  server.config.logger.info('\nstarting electron app...\n')

  if (options.watchElectron) {
    watchElectronEntrypoints(options, server, electronRuntime)
    setupManualElectronRestart(options, server, electronRuntime)
  }
  const disposeLinkedWorkspaceWatch = watchLinkedWorkspacePackages(options, server, electronRuntime)

  const close = async () => {
    isClosing = true
    disposeLinkedWorkspaceWatch()
    await stopElectron(child)
    await server.close()
  }

  process.once('SIGINT', () => {
    void close().finally(() => process.exit(0))
  })
  process.once('SIGTERM', () => {
    void close().finally(() => process.exit(0))
  })
}

function watchLinkedWorkspacePackages(options, server, electronRuntime) {
  const entries = listLinkedVelarosPackageRoots(options.root)
  if (entries.length === 0) return () => undefined

  const buildLockPaths = createElectronBuildLockPaths(options.root)
  const mainPackages = new Set([...MainBundledPlatformPackages, ...MainExternalEsmPlatformPackages])
  const changedPackages = new Set()
  const watchers = []
  let timer
  let readinessStartedAt = 0
  let stableFingerprint = null
  let stabilityStartedAt = 0
  let refreshChain = Promise.resolve()
  let disposed = false

  const flush = () => {
    clearTimeout(timer)
    if (disposed || changedPackages.size === 0) return
    if (buildLockPaths.some((lockPath) => existsSync(lockPath))) {
      stableFingerprint = null
      stabilityStartedAt = 0
      timer = setTimeout(flush, LinkedPackageBuildPollMs)
      return
    }

    const changedEntries = entries.filter((entry) => changedPackages.has(entry.name))
    if (!changedEntries.every(linkedPackageExportsReady)) {
      readinessStartedAt ||= Date.now()
      stableFingerprint = null
      stabilityStartedAt = 0
      if (Date.now() - readinessStartedAt < LinkedPackageBuildReadyTimeoutMs) {
        timer = setTimeout(flush, LinkedPackageBuildPollMs)
        return
      }
      server.config.logger.error(
        `linked package build did not restore complete exports: ${changedEntries
          .filter((entry) => !linkedPackageExportsReady(entry))
          .map((entry) => entry.name)
          .join(', ')}`
      )
      changedPackages.clear()
      readinessStartedAt = 0
      stableFingerprint = null
      stabilityStartedAt = 0
      return
    }

    const packageFingerprints = changedEntries.map((entry) => ({
      name: entry.name,
      value: linkedPackageDistFingerprint(entry),
    }))
    if (packageFingerprints.some(({ value }) => !value)) {
      timer = setTimeout(flush, LinkedPackageBuildPollMs)
      return
    }
    const fingerprint = packageFingerprints.map(({ name, value }) => `${name}:${value}`).join('|')

    const now = Date.now()
    if (fingerprint !== stableFingerprint) {
      stableFingerprint = fingerprint
      stabilityStartedAt = now
      timer = setTimeout(flush, LinkedPackageBuildPollMs)
      return
    }
    if (now - stabilityStartedAt < LinkedPackageBuildStableMs) {
      timer = setTimeout(flush, LinkedPackageBuildPollMs)
      return
    }

    const batch = [...changedPackages]
    changedPackages.clear()
    readinessStartedAt = 0
    stableFingerprint = null
    stabilityStartedAt = 0
    refreshChain = refreshChain
      .catch(() => undefined)
      .then(async () => {
        if (batch.some((name) => mainPackages.has(name))) {
          await rebuildElectronEntrypointsAfterChange(options, server, electronRuntime)
        }
        server.moduleGraph.invalidateAll()
        server.ws.send({ type: 'full-reload', path: '*' })
        server.config.logger.info(
          `linked packages refreshed after complete build: ${batch.join(', ')}`
        )
      })
      .catch((error) => {
        server.config.logger.error(
          `error refreshing linked packages:\n${error.stack ?? error.message}`
        )
      })
  }

  const schedule = (entry, filename) => {
    const changedPath = filename ? resolve(entry.realRoot, filename.toString()) : entry.realRoot
    if (filename && !isPathInside(changedPath, resolve(entry.realRoot, 'dist'))) return

    changedPackages.add(entry.name)
    readinessStartedAt = 0
    stableFingerprint = null
    stabilityStartedAt = 0
    clearTimeout(timer)
    timer = setTimeout(flush, LinkedPackageBuildPollMs)
  }

  for (const entry of entries) {
    try {
      const watcher = watchFileSystem(entry.realRoot, { recursive: true }, (_eventType, filename) =>
        schedule(entry, filename)
      )
      watcher.on('error', (error) => {
        server.config.logger.error(
          `linked package watcher failed for ${entry.name}: ${error.message}`
        )
      })
      watchers.push(watcher)
    } catch (error) {
      server.config.logger.error(
        `unable to watch linked package ${entry.name}: ${error.stack ?? error.message}`
      )
    }
  }

  return () => {
    disposed = true
    clearTimeout(timer)
    for (const watcher of watchers) watcher.close()
  }
}

function watchChatGptPluginExtension(options, server) {
  const sourceRoot = resolveChatGptPluginHotReloadSource(options.root)
  server.watcher.add(sourceRoot)

  let timer
  let packageChain = Promise.resolve()
  const schedulePackage = (filePath) => {
    const resolvedFilePath = resolve(options.root, filePath)
    if (resolvedFilePath !== sourceRoot && !resolvedFilePath.startsWith(sourceRoot + sep)) return
    clearTimeout(timer)
    timer = setTimeout(() => {
      packageChain = packageChain
        .catch(() => undefined)
        .then(async () => {
          await packageChatGptPluginForDev(options.root)
          server.config.logger.info(
            'ChatGPT plugin extension updated; refresh the ChatGPT page to load it'
          )
        })
        .catch((error) => {
          server.config.logger.error(
            `error updating ChatGPT plugin extension:\n${error.stack ?? error.message}`
          )
        })
    }, 100)
  }

  server.watcher.on('add', schedulePackage)
  server.watcher.on('change', schedulePackage)
  server.watcher.on('unlink', schedulePackage)
}

function watchElectronEntrypoints(options, server, electronRuntime) {
  const shouldRebuild = createElectronChangeFilter(options.root)
  const watchRoots = createElectronWatchRoots(options.root)
  const buildLockPaths = createElectronBuildLockPaths(options.root)
  server.watcher.add(watchRoots)

  let timer
  let rebuildChain = Promise.resolve()

  const flushRebuild = () => {
    clearTimeout(timer)
    if (buildLockPaths.some((lockPath) => existsSync(lockPath))) {
      timer = setTimeout(flushRebuild, 250)
      return
    }

    rebuildChain = rebuildChain.then(() =>
      rebuildElectronEntrypointsAfterChange(options, server, electronRuntime)
    )
  }

  const scheduleRebuild = (filePath) => {
    if (!shouldRebuild(filePath)) return

    clearTimeout(timer)
    timer = setTimeout(flushRebuild, 250)
  }

  server.watcher.on('add', scheduleRebuild)
  server.watcher.on('change', scheduleRebuild)
  server.watcher.on('unlink', scheduleRebuild)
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
    electronRuntime.setRestarting(true)
    await stopElectron(electronRuntime.getChild())
    electronRuntime.setChild(
      startElectron(options.root, options.electronArgs, electronRuntime.onElectronClose)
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
  assertInstalledVelarosPackageVersions(options.root)
  const elapsedMs = await buildElectronEntrypoints(options)
  logger.info(`electron main/preload built with esbuild in ${elapsedMs}ms`)

  if (options.buildOnly) return

  // 开发实例复用内容一致的本地 Skill 市场；源码增删改或产物缺失时按内容指纹重新生成。
  if (!process.env.VELAROS_SKILL_MARKET_BASE?.trim()) {
    const { packageSkillMarket } = await import('../build/packageSkillMarket.mjs')
    await packageSkillMarket({ onlyIfChanged: true })
    process.env.VELAROS_SKILL_MARKET_BASE = pathToFileURL(
      resolveGeneratedPath(options.root, 'skills')
    ).href
  }

  if (chatGptPluginHotReloadEnabled(options.root)) {
    await packageChatGptPluginForDev(options.root)
    logger.info('ChatGPT plugin extension hot reload is active')
  }

  await cleanupStaleElectronProcessGroup()
  await prepareRendererDependencyCache(options.root, logger)
  await startRendererAndElectron(options)
}

main().catch((error) => {
  createLogger().error(`error during fast dev startup:\n${error.stack ?? error.message}`)
  process.exit(1)
})
