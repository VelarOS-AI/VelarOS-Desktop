#!/usr/bin/env bun
// 用途：把 headless sidecar-host 打成可在裸 Node 24+ 上跑的自包含 bundle，并机械证明它不可达 Electron。
// Node 24 与语言宿主 packages/desktop/src/config.ts 的内置运行时契约一致；进程锁使用 node:sqlite。

import { existsSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveGeneratedPath } from '../generatedPaths.mjs'

const ScriptDirectory = dirname(fileURLToPath(import.meta.url))
const RootDirectory = resolve(ScriptDirectory, '../..')

/** 入口与产物落点。产物目录形状对齐语言 L3 的 service payload（`payload` 目录 + `entry` 文件）。 */
const EntryPoint = resolve(RootDirectory, 'src/sidecar-host/index.ts')
const OutputDirectory = resolveGeneratedPath(RootDirectory, 'sidecar')
const OutputFileName = 'main.js'
const OutputFile = resolve(OutputDirectory, OutputFileName)

/**
 * Electron 符号的 headless 替身（0002 规格 §2）：整个模块名换实现，而不是改调用点。
 * 这样 `src/main/**` 那套服务层源码一个字都不用动，两种宿主共享同一份代码。
 */
const ModuleSubstitutions = new Map([
  ['electron', resolve(RootDirectory, 'src/sidecar-host/adapters/HeadlessElectron.ts')],
  ['electron-store', resolve(RootDirectory, 'src/sidecar-host/adapters/HeadlessSettingsStore.ts')],
])

/**
 * 按**解析后的绝对路径**替换的本仓模块（0002 规格 §2 替身表的 typed-ipc 一行）。
 *
 * 上面那张表按 specifier 匹配，对 `src/main/ipc/TypedIpc` 不管用：它的消费方
 * （`ChatStreamBridge` 等）写的是相对路径，同一个文件在不同 importer 下 specifier 各不相同。
 * 所以这里改成「先按末段筛，再核对解析出来的绝对路径」——两道都对才替换，同名文件误伤不了。
 *
 * 替的仍然是模块而不是调用点：`ChatStreamBridge` 里那两行 `typedIpc.renderer.send(...)`
 * 一个字不动，Electron 组合根照旧走 `@electron-toolkit/typed-ipc`。
 */
const PathModuleSubstitutions = new Map([
  [
    resolve(RootDirectory, 'src/main/ipc/TypedIpc.ts'),
    resolve(RootDirectory, 'src/sidecar-host/adapters/HeadlessTypedIpc.ts'),
  ],
  [
    resolve(RootDirectory, 'src/main/storage/core/DataRootLockConnection.ts'),
    resolve(RootDirectory, 'src/sidecar-host/adapters/HeadlessDataRootLockConnection.ts'),
  ],
])

/** `PathModuleSubstitutions` 的 specifier 末段过滤器（先便宜地筛一道，再做路径解析）。 */
const PathSubstitutionPattern = /(?:^|\/)(?:ipc\/TypedIpc|DataRootLockConnection)$/u

/** tsconfig paths 的等价物；打包器不读 tsconfig，别名在这里显式钉死。 */
const PathAliasPrefixes = [
  ['@velaros/ipc/', resolve(RootDirectory, 'packages/ipc/src') + '/'],
  ['@main/', resolve(RootDirectory, 'src/main') + '/'],
  ['@mods/', resolve(RootDirectory, 'src/mods') + '/'],
  ['@shared/', resolve(RootDirectory, 'src/shared') + '/'],
]
const PathAliasExact = new Map([
  ['@velaros/ipc', resolve(RootDirectory, 'packages/ipc/src/index.ts')],
])

/**
 * `ws` 的两个可选原生加速件。它们在 `ws` 内部就是 try/catch require，缺席即回落到纯 JS 实现；
 * 打进 bundle 反而会把一个原生模块带进「纯 Node 跑得起来」的承诺里。
 */
const ExternalModules = ['bufferutil', 'utf-8-validate']

/**
 * 成品 bundle 里绝不允许出现的模块解析。
 *
 * 这是 W2 验收「Electron 产品行为零变化 + sidecar 跑在裸 Node」里可机械化的那一半：
 * 只要 bundle 里还剩一处对 `electron` 的运行期解析，它在没有 Electron 的 Node 上就会当场炸。
 */
const ForbiddenRuntimeSpecifiers = [
  'electron',
  'electron-store',
  'better-sqlite3',
  // typed-ipc 的 main 入口在模块顶层就 `import { ipcMain } from 'electron'`。它出现在
  // bundle 里 = `src/main/ipc/TypedIpc` 的替换漏了（P2a-1 起 chat 流桥会引到它）。
  '@electron-toolkit/typed-ipc/main',
]

function readRootPackageVersion() {
  const packageJson = JSON.parse(readFileSync(resolve(RootDirectory, 'package.json'), 'utf8'))
  return typeof packageJson.version === 'string' ? packageJson.version : 'unknown'
}

/** 别名解析出来的是无扩展名路径；扩展名与目录 index 由这里补齐（tsconfig 的解析语义）。 */
const SourceExtensions = ['.ts', '.tsx', '.mts', '.js', '.mjs', '.json']

function resolveSourceFile(candidatePath) {
  if (existsSync(candidatePath) && statSync(candidatePath).isFile()) return candidatePath

  for (const extension of SourceExtensions) {
    const withExtension = `${candidatePath}${extension}`
    if (existsSync(withExtension)) return withExtension
  }

  for (const extension of SourceExtensions) {
    const asIndex = resolve(candidatePath, `index${extension}`)
    if (existsSync(asIndex)) return asIndex
  }

  return null
}

/**
 * 只拦本仓自有的 specifier。
 *
 * 刻意不写 `/.*​/`：全量 filter 会让插件挤进 node_modules 的每一次解析，而打包器对
 * 「插件看过但没接管」的模块走的是另一条路径——实测会把 `@velaros-ai/core/logger` 整个
 * 摇掉却留下对它的引用（`logRuntime is not defined`）。窄 filter 让第三方解析完全走原路。
 */
const OwnSpecifierPattern = /^(?:electron(?:-store)?$|@velaros\/ipc|@main\/|@mods\/|@shared\/)/u

/** 把 tsconfig paths 与 Electron 替身接进打包器解析。 */
function createResolutionPlugin() {
  return {
    name: 'velaros-sidecar-resolution',
    setup(build) {
      build.onResolve({ filter: OwnSpecifierPattern }, (args) => {
        const substitution = ModuleSubstitutions.get(args.path)
        if (substitution) return { path: substitution }

        const aliased = resolveAliasedPath(args.path)
        if (!aliased) return undefined

        const resolved = resolveSourceFile(aliased)
        if (!resolved)
          throw new Error(`别名 ${args.path} 指向的文件不存在（尝试过 ${aliased} 及其扩展名）。`)
        // 别名也可能指向被路径替换的模块（`@main/ipc/TypedIpc`），所以替换判定放在
        // 解析之后：无论 specifier 写成哪种形态，同一个文件只有一种去向。
        return { path: PathModuleSubstitutions.get(resolved) ?? resolved }
      })

      // 相对路径引到的本仓替身（`../ipc/TypedIpc`）。窄 filter + 解析后核对绝对路径，
      // 两道都对才接管；不匹配就返回 undefined 让原路解析继续。
      build.onResolve({ filter: PathSubstitutionPattern }, (args) => {
        if (!args.importer) return undefined

        const resolved = resolveSourceFile(resolve(dirname(args.importer), args.path))
        if (!resolved) return undefined

        const substitution = PathModuleSubstitutions.get(resolved)
        return substitution ? { path: substitution } : undefined
      })
    },
  }
}

/** 把一个 import specifier 折成绝对路径；不是别名则返回 null。 */
function resolveAliasedPath(specifier) {
  const exact = PathAliasExact.get(specifier)
  if (exact) return exact

  for (const [prefix, target] of PathAliasPrefixes) {
    if (specifier.startsWith(prefix)) return `${target}${specifier.slice(prefix.length)}`
  }

  return null
}

/**
 * 静态证明：产物里没有对禁用模块的运行期解析。
 *
 * 检查的是 `import ... from "x"` / `require("x")` / `import("x")` 这三种解析形态，而不是
 * 「文件里出现过 electron 这个词」——注释、错误文案、`electron-user-data` 这类路径段都
 * 合法地含有它，把它们算成违规会让这道证明第一天就被关掉。
 */
function assertNoForbiddenRuntimeSpecifiers(bundleSource) {
  const violations = []
  for (const specifier of ForbiddenRuntimeSpecifiers) {
    const quoted = specifier.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
    const pattern = new RegExp(
      `(?:from\\s*|require\\s*\\(\\s*|import\\s*\\(\\s*|import\\s*)['"]${quoted}['"]`,
      'gu'
    )
    const matches = bundleSource.match(pattern)
    if (matches) violations.push(`${specifier}（${matches.length} 处）`)
  }

  if (violations.length > 0) {
    console.error('sidecar bundle 仍可达被禁模块，它在裸 Node 上跑不起来：')
    for (const violation of violations) console.error(`- ${violation}`)
    process.exit(1)
  }
}

rmSync(OutputDirectory, { force: true, recursive: true })

const appVersion = readRootPackageVersion()
const result = await Bun.build({
  entrypoints: [EntryPoint],
  outdir: OutputDirectory,
  naming: { entry: OutputFileName },
  target: 'node',
  format: 'esm',
  minify: false,
  sourcemap: 'none',
  external: ExternalModules,
  define: {
    'process.env.VELAROS_SIDECAR_APP_VERSION': JSON.stringify(appVersion),
  },
  plugins: [createResolutionPlugin()],
})

if (!result.success) {
  console.error('sidecar bundle 构建失败：')
  for (const log of result.logs) console.error(log.message ?? log)
  process.exit(1)
}

const bundleSource = readFileSync(OutputFile, 'utf8')
assertNoForbiddenRuntimeSpecifiers(bundleSource)

// payload 目录自带模块类型声明：产物是 ESM，而 Node 判定模块类型只看最近的 package.json。
// 少了它，`node main.js` 会先按 CJS 解析失败再重解析成 ESM——一次可见的警告加一次白花的开销。
writeFileSync(
  resolve(OutputDirectory, 'package.json'),
  `${JSON.stringify({ name: 'velaros-sidecar-host', private: true, type: 'module', main: OutputFileName, version: appVersion, engines: { node: '>=24' } }, undefined, 2)}\n`,
  'utf8'
)

console.log(
  `OK: sidecar bundle -> ${relative(RootDirectory, OutputFile)}` +
    `（${(bundleSource.length / 1024).toFixed(0)} KB，app 版本 ${appVersion}，` +
    `禁用模块 ${ForbiddenRuntimeSpecifiers.join(' / ')} 均不可达）`
)
