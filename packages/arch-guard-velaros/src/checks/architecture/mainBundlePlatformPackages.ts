/**
 * 用途：主进程内联包名单的反向漂移门。
 *
 * `scripts/build/mainBundledPlatformPackages.json` 决定哪些 `@velaros-ai/*` 被**打进**主进程
 * bundle；名单外的包会被 externalize 成运行时 `require()`。而平台包一律 ESM-only（package.json
 * 的 exports 只有 `import` 条件），CJS 的主进程 require 它必抛 ERR_PACKAGE_PATH_NOT_EXPORTED
 * ——不是某个功能坏掉，是 app 起不来。2026-08-07 就是这么崩的：`@velaros-ai/remote-host` 与
 * `@velaros-ai/surface-protocol` 进了主进程源码却没进名单。
 *
 * devFast 已有正向校验（名单 ⊆ package.json 依赖），本门补上反向：**进了主进程 bundle 的
 * 值引用，必须在名单里**。两个方向合起来才闭合。
 *
 * 两层覆盖，对应两条真实的进入路径：
 *   1. 直接层——主进程 bundle 的仓内源码（main / shared / packages/ipc/src，后者经 `@velaros/ipc`
 *      alias 内联）里的值导入。
 *   2. 传递层——名单内平台包自己声明的 `@velaros-ai/*` 依赖。externalize 作用于整张依赖图，
 *      名单内的包 import 一个名单外的包，崩法与第一层一模一样。
 *
 * 类型导入永远豁免：TS 与 esbuild 都会把它整条擦掉，不留任何运行时引用。
 */
import { existsSync, readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import type { CheckReportSection, CheckRunContext } from '@velaros-ai/arch-guard/plugin'
import {
  collectFiles,
  defineCheck,
  getPackageNameFromSpecifier,
  normalizePathSeparators,
  stripCodeComments,
} from '@velaros-ai/arch-guard/plugin'

const SourceExtensions = new Set(['.ts', '.tsx', '.mts'])
const ManifestFilePath = 'scripts/build/mainBundledPlatformPackages.json'
const PlatformPackageScope = '@velaros-ai/'

/**
 * 会被打进主进程 bundle 的仓内源码。
 *
 * `packages/ipc/src` 在 electron.vite.config.ts 里既走 `@velaros/ipc` alias 又进
 * externalizeDeps.exclude，等于源码直接内联进主进程图，所以它的值导入与 main 同罪。
 * 注意 preload 不在此列：它有自己的一份更小的 exclude 名单（只有 core + ipc），
 * 是另一道尚未机械化的缝，别在这里顺手一起判。
 */
const MainBundleSourceDirectories = Object.freeze([
  'apps/desktop/src/main',
  'apps/desktop/src/shared',
  'packages/ipc/src',
])

// import/export 子句里不可能出现引号，用 [^'"] 把子句锁死在单条语句内：否则惰性量词会跨过
// 前一条语句的 specifier，把别人的绑定当成本条的子句读。
const PlatformSpecifierPattern = String.raw`@velaros-ai\/[^'"]+`
const StaticImportPattern = new RegExp(
  String.raw`\b(?:import|export)\b([^'"]*?)\bfrom\s*['"](${PlatformSpecifierPattern})['"]`,
  'g'
)
// 副作用导入 / 动态 import / require：没有可擦除的类型子句，一律是运行时引用。
const RuntimeReferencePatterns = Object.freeze([
  new RegExp(String.raw`\bimport\s*['"](${PlatformSpecifierPattern})['"]`, 'g'),
  new RegExp(String.raw`\bimport\s*\(\s*['"](${PlatformSpecifierPattern})['"]`, 'g'),
  new RegExp(String.raw`\brequire\s*\(\s*['"](${PlatformSpecifierPattern})['"]`, 'g'),
])

interface PackageReference {
  /** 触发引用的位置：仓内相对路径，或名单内包名（传递层）。 */
  readonly origin: string
  /** 原始 specifier，便于直接 grep 定位。 */
  readonly specifier: string
}

const mainBundlePlatformPackages = defineCheck({
  id: 'velaros/main-bundle-platform-packages',
  title: 'Main Bundle Platform Packages',
  description:
    '进入主进程 bundle 的 @velaros-ai 值引用必须登记在 scripts/build/mainBundledPlatformPackages.json；漏登记会被 externalize 成 CJS require，ESM-only 平台包启动即崩。',
  verifies: [
    'main / shared / packages/ipc/src 的值导入包是否都在主进程内联名单里（类型导入豁免）。',
    '名单内平台包声明的 @velaros-ai 依赖是否也在名单里（externalize 作用于整张依赖图）。',
  ],
  tags: ['velaros', 'packages', 'boundary', 'build'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const manifestPath = resolve(context.rootDir, ManifestFilePath)
    const bundled = readBundledPackages(manifestPath)
    if (bundled === null) {
      report
        .section('Main bundle package manifest')
        .add(
          `${ManifestFilePath}: 主进程内联包名单缺失或不是字符串数组；externalize 边界无法校验。`
        )
      return
    }

    reportSourceImports(context, report.section('Main bundle source imports'), bundled)
    reportPackageClosure(context, report.section('Main bundle package closure'), bundled)
  },
})

export { mainBundlePlatformPackages }

/** 第一层：仓内源码的值导入。 */
function reportSourceImports(
  context: CheckRunContext,
  section: CheckReportSection,
  bundled: ReadonlySet<string>
): void {
  const offenders = new Map<string, PackageReference[]>()

  for (const sourceDirectory of MainBundleSourceDirectories) {
    const absoluteDirectory = resolve(context.rootDir, sourceDirectory)
    if (!existsSync(absoluteDirectory)) continue

    for (const file of collectFiles(absoluteDirectory, SourceExtensions)) {
      const source = stripCodeComments(context.cache.readSource(file))
      const relativePath = normalizePathSeparators(relative(context.rootDir, file))

      for (const specifier of collectRuntimeSpecifiers(source)) {
        const packageName = getPackageNameFromSpecifier(specifier)
        if (packageName === null || bundled.has(packageName)) continue
        addOffender(offenders, packageName, { origin: relativePath, specifier })
      }
    }
  }

  for (const [packageName, references] of sortedEntries(offenders)) {
    section.add(
      `${packageName}: 被主进程 bundle 的源码值导入，却不在 ${ManifestFilePath} 内联名单里；` +
        `构建会把它 externalize 成运行时 require()，而平台包只导出 ESM，启动即 ` +
        `ERR_PACKAGE_PATH_NOT_EXPORTED。请把 ${packageName} 加进该名单` +
        `（electron.vite.config.ts 与 scripts/dev/devFast.mjs 共读这一份），` +
        `或把下列导入改成 \`import type\`（类型导入会被完整擦除，不需要登记）。`
    )
    for (const reference of references) {
      section.add(`  · ${reference.origin}（${reference.specifier}）`)
    }
  }
}

/** 第二层：名单内平台包自身声明的 @velaros-ai 依赖。 */
function reportPackageClosure(
  context: CheckRunContext,
  section: CheckReportSection,
  bundled: ReadonlySet<string>
): void {
  const offenders = new Map<string, PackageReference[]>()

  for (const packageName of [...bundled].sort()) {
    // 读不到 package.json 只说明依赖没装（全新检出 / 发布 tarball 内跑 check），
    // 不是架构违规；此时这一条无从判定，跳过而不是伪造结论。
    const dependencies = readPackageDependencies(
      resolve(context.rootDir, 'node_modules', packageName, 'package.json')
    )
    if (dependencies === null) continue

    for (const dependency of dependencies) {
      if (!dependency.startsWith(PlatformPackageScope) || bundled.has(dependency)) continue
      addOffender(offenders, dependency, { origin: packageName, specifier: dependency })
    }
  }

  for (const [packageName, references] of sortedEntries(offenders)) {
    const dependents = references.map((reference) => reference.origin).join(' / ')
    section.add(
      `${packageName}: 被内联名单里的 ${dependents} 声明为依赖，自己却不在 ${ManifestFilePath} 里；` +
        `externalize 作用于整张依赖图，名单内的包 import 名单外的包同样会退化成 CJS require。` +
        `请把 ${packageName} 一并加进名单，或去掉该依赖。`
    )
  }
}

/**
 * 扫出一份源码里所有「会在运行时留下模块引用」的平台包 specifier。
 *
 * 类型导入被完整擦除，永远不会变成 require，所以两种形态都豁免：语句级
 * `import type { A } from 'p'`，以及整条 named 子句全是内联 `{ type A, type B }`。
 * 混用（`{ type A, B }`）、默认导入、`* as ns` 一律算值引用。
 */
function collectRuntimeSpecifiers(source: string): readonly string[] {
  const specifiers = new Set<string>()

  for (const match of source.matchAll(StaticImportPattern)) {
    const specifier = match[2]
    if (specifier === undefined || isTypeOnlyClause(match[1] ?? '')) continue
    specifiers.add(specifier)
  }

  for (const pattern of RuntimeReferencePatterns) {
    for (const match of source.matchAll(pattern)) {
      const specifier = match[1]
      if (specifier !== undefined) specifiers.add(specifier)
    }
  }

  return [...specifiers]
}

/** 判定 import/export 子句是否会被类型擦除掉（不留运行时引用）。 */
function isTypeOnlyClause(clause: string): boolean {
  const normalized = clause.trim()
  // `import type …` / `export type …` 整条被擦除。注意 `import type from 'p'` 是把默认导出
  // 命名成 `type` 的值导入，所以 `type` 后面必须还跟着东西才算类型语句。
  if (isTypeMarked(normalized)) return true

  // 只有纯 named 子句才可能整条被擦除；`Default, { … }` 与 `* as ns` 都会留下运行时引用。
  const named = normalized.match(/^\{([^}]*)\}$/)
  if (named === null) return false

  const bindings = (named[1] ?? '')
    .split(',')
    .map((binding) => binding.trim())
    .filter((binding) => binding.length > 0)
  // `import {} from 'p'` 没有可擦除的绑定，等同副作用导入。
  if (bindings.length === 0) return false

  return bindings.every(isTypeMarked)
}

/** `type X` / `type X as Y` 形态判定；裸 `type`（真的叫这个名字的绑定）不算。 */
function isTypeMarked(text: string): boolean {
  return /^type\s+\S/.test(text)
}

/** 读取并在边界校验内联包名单；缺失或结构非法时返回 null。 */
function readBundledPackages(manifestPath: string): ReadonlySet<string> | null {
  let json: unknown
  try {
    json = JSON.parse(readFileSync(manifestPath, 'utf8'))
  } catch {
    return null
  }
  if (!Array.isArray(json) || !json.every((entry) => typeof entry === 'string')) return null
  return new Set(json)
}

/** 读取一个包声明的 dependencies 包名；读不到或结构非法时返回 null（本条无从判定）。 */
function readPackageDependencies(packageJsonPath: string): readonly string[] | null {
  let json: unknown
  try {
    json = JSON.parse(readFileSync(packageJsonPath, 'utf8'))
  } catch {
    return null
  }
  if (!isRecord(json)) return null
  const dependencies = json.dependencies
  if (dependencies === undefined) return []
  if (!isRecord(dependencies)) return null
  return Object.keys(dependencies)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function addOffender(
  offenders: Map<string, PackageReference[]>,
  packageName: string,
  reference: PackageReference
): void {
  const bucket = offenders.get(packageName)
  if (bucket) {
    bucket.push(reference)
  } else {
    offenders.set(packageName, [reference])
  }
}

/** 输出稳定排序：包名字典序，组内按来源字典序。 */
function sortedEntries(
  offenders: ReadonlyMap<string, readonly PackageReference[]>
): ReadonlyArray<readonly [string, readonly PackageReference[]]> {
  return [...offenders.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(
      ([packageName, references]) =>
        [
          packageName,
          [...references].sort((left, right) => left.origin.localeCompare(right.origin)),
        ] as const
    )
}
