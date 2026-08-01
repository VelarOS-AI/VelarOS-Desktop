#!/usr/bin/env node
// 用途：启动 VelarOS Electron 快速开发环境和 main 进程构建链。

import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { basename, dirname, extname, join, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

import { resolveConfig } from 'electron-vite'
import { build as esbuild } from 'esbuild'
import { createLogger, createServer } from 'vite'

import {
  packageWebAgentBridgeForDev,
  resolveWebAgentBridgeHotReloadSource,
  webAgentBridgeHotReloadEnabled,
} from './webAgentBridgeHotReload.mjs'

const require = createRequire(import.meta.url)

// 独立包统一从当前仓 node_modules 的已构建 dist 打进 Electron CJS 主进程。
// `bun run link:local` 可把这些目录显式切到 sibling checkout，但生产清单和默认安装
// 始终只依赖私有 registry，不再要求固定的兄弟仓目录结构。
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
// 这张表此前是手抄的，于是 2026-07-29 并仓改名之后它留着一条 `@velaros-ai/kernel-sdk`——那个包
// 早就不存在了，别名指向一个空路径，**一年没人喊过红**；`@velaros-ai/kernel-client` 同理（本仓
// 代码明写「不经 kernel-client」，它只是 node_modules 里的安装残留）。两条都在本批删除，并把
// 「名单 ⊆ package.json 声明的依赖」咬成 {@link createAliasMap} 里的 fail-fast：再有一次改名，
// `bun run dev` 当场抛，而不是安静地少打一个包。
//
// ## 同形的第二份名单（改这里通常也要改那里）
// `electron.vite.config.ts` 的 `main.build.externalizeDeps.exclude` 表达的是同一件事
// （哪些 @velaros 包不外部化 = 打进主进程），删掉上面两条之后两份集合逐字相等。它跑在另一条
// 工具链上（TS 配置，`bun run build` / `--vite-main` 兜底路径），本批没有把两者并成一份单源。
const MainBundledWorkspacePackages = [
  '@velaros-ai/agent',
  '@velaros-ai/browser',
  '@velaros-ai/computer',
  '@velaros-ai/core',
  '@velaros-ai/game',
  '@velaros-ai/memory',
  '@velaros-ai/model',
  '@velaros-ai/office-tools',
  '@velaros-ai/system-tools',
  '@velaros-ai/workspace',
]

// 值不能由包名推出来的那几格：合包后一包一 dist 根，子路径（browser/core、memory/knowledge、
// agent/protocol …）由 esbuild alias 的前缀匹配自动落到同名 dist 子目录，只有 dist 布局与导出
// 子路径不同名的两格需要显式条目（esbuild 取最长匹配）；另外两格走源码而不是 dist。
const WorkspaceAliasOverrides = {
  '@velaros-ai/agent/chat-stream': './node_modules/@velaros-ai/agent/dist/chat/stream',
  '@velaros-ai/workspace/agent': './node_modules/@velaros-ai/workspace/dist/agent-runtime',
  '@velaros/ipc': './packages/ipc/src',
  '@shared': './apps/desktop/src/shared',
}

const FastDevFallbackArgs = ['node_modules/.bin/electron-vite', 'dev']
const ElectronStopTimeoutMs = 5_000
const ElectronKillTimeoutMs = 1_000
const DevFastElectronPidFile = join(process.cwd(), 'node_modules/.cache/velaros-dev/electron.pid')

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

    if (arg === '--vite-main') {
      options.useViteMain = true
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

    if (arg.startsWith('-')) {
      options.useViteMain = true
      continue
    }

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
    options.useViteMain = true
    return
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
      options.useViteMain = true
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

/**
 * 内联包名单 + 不规则条目 → esbuild 别名表。
 *
 * 顺带把「名单跟着 package.json 长」咬成机械闸：名单里出现一个已经不是本仓依赖的包就当场抛。
 * 判据是这条表此前留了一年的 `kernel-sdk` 幽灵条目（判据全文见名单上方注释）——别名指向空路径
 * 时 esbuild 不会报错，它只是安静地不匹配，于是「少打一个包」和「一切正常」长得一模一样。
 * 反方向（package.json 有、名单没有）**刻意不判**：那是 renderer 专属包与工具链包的正常状态。
 */
function createAliasMap(root) {
  const manifest = require(resolve(root, 'package.json'))
  const declared = new Set([
    ...Object.keys(manifest.dependencies ?? {}),
    ...Object.keys(manifest.devDependencies ?? {}),
  ])
  const stale = MainBundledWorkspacePackages.filter((name) => !declared.has(name))
  if (stale.length > 0) {
    throw new Error(
      `devFast 主进程内联包名单与 package.json 脱节：${stale.join('、')} 已不是本仓依赖。` +
        '删掉这些条目，或按 docs/ecosystem-repo-topology.md §2 的并仓改名表换成新包名；' +
        'electron.vite.config.ts 的 externalizeDeps.exclude 通常要同批改。'
    )
  }

  return Object.fromEntries(
    [
      ...Object.entries(WorkspaceAliasOverrides),
      ...MainBundledWorkspacePackages.map((name) => [name, `./node_modules/${name}/dist`]),
    ].map(([key, value]) => [key, resolve(root, value)])
  )
}

function createElectronWatchRoots(root) {
  const aliasMap = createAliasMap(root)
  return [
    resolve(root, 'apps/desktop/src/main'),
    resolve(root, 'apps/desktop/src/preload'),
    resolve(root, 'apps/desktop/src/shared'),
    ...Object.values(aliasMap),
  ]
}

function createElectronChangeFilter(root) {
  const watchRoots = createElectronWatchRoots(root).map((watchRoot) => resolve(watchRoot))

  return (filePath) => {
    const resolvedFilePath = resolve(root, filePath)
    return watchRoots.some(
      (watchRoot) => resolvedFilePath === watchRoot || resolvedFilePath.startsWith(watchRoot + sep)
    )
  }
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
            "import path from 'node:path'",
            `export default path.join(__dirname, ${JSON.stringify(runtimeRelativePath)})`,
          ].join('\n'),
          loader: 'js',
        }
      })
    },
  }
}

async function buildElectronEntrypoints(options) {
  const root = options.root
  const outDir = resolve(root, options.outDir ?? 'out')
  const alias = createAliasMap(root)
  const common = {
    absWorkingDir: root,
    alias,
    bundle: true,
    conditions: ['node'],
    format: 'cjs',
    legalComments: 'none',
    logLevel: 'warning',
    logOverride: {
      'empty-import-meta': 'silent',
    },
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
      entryPoints: ['apps/desktop/src/main/index.ts'],
      outfile: join(outDir, 'main/index.js'),
      plugins: [createAssetPlugin(outDir)],
    }),
    esbuild({
      ...common,
      entryPoints: ['apps/desktop/src/preload/index.ts'],
      outfile: join(outDir, 'preload/index.js'),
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
  if (webAgentBridgeHotReloadEnabled(options.root)) {
    watchWebAgentBridgeExtension(options, server)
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
    setupManualElectronRestart(server, electronRuntime)
  }

  const close = async () => {
    isClosing = true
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

function watchWebAgentBridgeExtension(options, server) {
  const sourceRoot = resolveWebAgentBridgeHotReloadSource(options.root)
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
          await packageWebAgentBridgeForDev(options.root)
          server.config.logger.info(
            'web agent bridge extension updated; refresh the ChatGPT page to load it'
          )
        })
        .catch((error) => {
          server.config.logger.error(
            `error updating web agent bridge extension:\n${error.stack ?? error.message}`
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
  server.watcher.add(watchRoots)

  let timer
  let rebuildChain = Promise.resolve()

  const scheduleRebuild = (filePath) => {
    if (!shouldRebuild(filePath)) return

    clearTimeout(timer)
    timer = setTimeout(() => {
      rebuildChain = rebuildChain.then(() =>
        rebuildElectronEntrypointsAfterChange(options, server, electronRuntime)
      )
    }, 80)
  }

  server.watcher.on('add', scheduleRebuild)
  server.watcher.on('change', scheduleRebuild)
  server.watcher.on('unlink', scheduleRebuild)
}

function setupManualElectronRestart(server, electronRuntime) {
  if (!process.stdin.isTTY) return

  server.config.logger.info(
    'main/preload changes rebuild without killing the app; type "r" + Enter to restart Electron.\n'
  )
  process.stdin.setEncoding('utf8')
  process.stdin.resume()
  process.stdin.on('data', (chunk) => {
    const command = chunk.trim().toLowerCase()
    if (command !== 'r' && command !== 'rs' && command !== 'restart') return

    void electronRuntime.restart()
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

function runViteMainFallback(argv) {
  const child = spawn(process.execPath, [...FastDevFallbackArgs, ...toViteMainFallbackArgs(argv)], {
    cwd: process.cwd(),
    stdio: 'inherit',
  })
  child.on('close', (code) => process.exit(code ?? 0))
}

function toViteMainFallbackArgs(argv) {
  const fastOnlyFlags = new Set([
    '--auto-restart-main',
    '--build-only',
    '--bind-data-component',
    '--no-auto-restart-main',
    '--no-bind-data-component',
    '--no-main-watch',
    '--vite-main',
  ])

  return argv.filter((arg) => !fastOnlyFlags.has(arg))
}

async function main() {
  const argv = process.argv.slice(2)
  const options = parseArgs(argv)

  if (options.useViteMain || isEnabledEnv(process.env.VELAROS_DEV_USE_VITE_MAIN)) {
    runViteMainFallback(argv)
    return
  }

  const logger = createLogger(options.logLevel)
  const elapsedMs = await buildElectronEntrypoints(options)
  logger.info(`electron main/preload built with esbuild in ${elapsedMs}ms`)

  if (options.buildOnly) return

  // 未发布的最新 Skill 还不在远端 Release 清单里。开发实例每次启动都从源码重新
  // 打包本地市场，保证设置页与新手引导看到的就是当前工作树，而不是旧版远端目录。
  if (!process.env.VELAROS_SKILL_MARKET_BASE?.trim()) {
    await import('../build/packageSkillMarket.mjs')
    process.env.VELAROS_SKILL_MARKET_BASE = pathToFileURL(join(options.root, 'dist-skills')).href
  }

  if (webAgentBridgeHotReloadEnabled(options.root)) {
    await packageWebAgentBridgeForDev(options.root)
    logger.info('web agent bridge extension hot reload is active')
  }

  await cleanupStaleElectronProcessGroup()
  await startRendererAndElectron(options)
}

main().catch((error) => {
  createLogger().error(`error during fast dev startup:\n${error.stack ?? error.message}`)
  process.exit(1)
})
