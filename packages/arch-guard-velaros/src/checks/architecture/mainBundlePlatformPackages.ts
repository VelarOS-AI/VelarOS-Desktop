/**
 * 用途：检查主进程静态 ESM 依赖的打包归属。
 *
 * 内联名单与外部 ESM 名单共同登记主进程使用的平台包；二者互斥。
 * 仓内源码使用静态 import/export，包的传递依赖也必须有明确归属。
 * 类型引用在编译时擦除，不参与运行时打包登记。
 */
import { existsSync, readFileSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import ts from 'typescript'

import type { CheckReportSection, CheckRunContext } from '@velaros-ai/arch-guard/plugin'
import {
  collectFiles,
  defineCheck,
  getPackageNameFromSpecifier,
  normalizePathSeparators,
} from '@velaros-ai/arch-guard/plugin'

const SourceExtensions = new Set(['.ts', '.tsx', '.mts'])
const ManifestFilePath = 'scripts/build/mainBundledPlatformPackages.json'
const NativeEsmManifestFilePath = 'scripts/build/mainExternalEsmPlatformPackages.json'
const PlatformPackageScope = '@velaros-ai/'

/**
 * 会被打进主进程 bundle 的仓内源码。
 *
 * `packages/ipc/src` 在 electron.vite.config.ts 里既走 `@velaros/ipc` alias 又进
 * externalizeDeps.exclude，等于源码直接内联进主进程图，所以它的值导入与 main 同罪。
 * 注意 preload 不在此列：它有自己的一份更小的 exclude 名单（只有 core + ipc），
 * 是另一道尚未机械化的缝，别在这里顺手一起判。
 */
const MainBundleSourceDirectories = Object.freeze(['src/main', 'src/shared', 'packages/ipc/src'])

interface RuntimeReference {
  /** 当前代码的模块加载方式。 */
  readonly kind: 'static' | 'dynamic' | 'require'
  /** 平台包及其子路径。 */
  readonly specifier: string
}

interface PackageReference {
  /** 触发引用的位置：仓内相对路径，或名单内包名（传递层）。 */
  readonly origin: string
  /** 原始 specifier，便于直接 grep 定位。 */
  readonly specifier: string
}

const mainBundlePlatformPackages = defineCheck({
  id: 'velaros/main-bundle-platform-packages',
  title: 'Main Bundle Platform Packages',
  description: '主进程通过静态 ESM 导入平台包；每个运行时依赖必须唯一登记为内联或外部 ESM。',
  verifies: [
    'main / shared / packages/ipc/src 的静态值导入是否登记，且不使用 require 或动态 import。',
    '内联包的 @velaros-ai 传递依赖是否登记为内联或外部 ESM。',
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

    const nativeEsm = readBundledPackages(resolve(context.rootDir, NativeEsmManifestFilePath))
    if (nativeEsm === null) {
      report
        .section('Main bundle package manifest')
        .add(`${NativeEsmManifestFilePath}: 原生 ESM 名单缺失或无效。`)
      return
    }
    for (const name of nativeEsm) {
      if (bundled.has(name))
        report.section('Main bundle package manifest').add(`${name}: 不能同时内联与保留原生 ESM。`)
    }
    reportSourceImports(context, report.section('Main bundle source imports'), bundled, nativeEsm)
    reportPackageClosure(context, report.section('Main bundle package closure'), bundled, nativeEsm)
  },
})

export { mainBundlePlatformPackages }

/** 第一层：仓内源码的值导入。 */
function reportSourceImports(
  context: CheckRunContext,
  section: CheckReportSection,
  bundled: ReadonlySet<string>,
  nativeEsm: ReadonlySet<string>
): void {
  const offenders = new Map<string, PackageReference[]>()

  for (const sourceDirectory of MainBundleSourceDirectories) {
    const absoluteDirectory = resolve(context.rootDir, sourceDirectory)
    if (!existsSync(absoluteDirectory)) continue

    for (const file of collectFiles(absoluteDirectory, SourceExtensions)) {
      const source = context.cache.readSource(file)
      const relativePath = normalizePathSeparators(relative(context.rootDir, file))

      for (const reference of collectRuntimeReferences(file, source)) {
        const { specifier, kind } = reference
        const packageName = getPackageNameFromSpecifier(specifier)
        if (packageName === null) continue
        if (kind !== 'static') {
          section.add(
            `${relativePath}（${specifier}）: 主进程平台包必须使用静态 ESM 导入，禁止 ${kind === 'require' ? 'require()' : '动态 import()'}。`
          )
        }
        if (bundled.has(packageName) || nativeEsm.has(packageName)) continue
        addOffender(offenders, packageName, { origin: relativePath, specifier })
      }
    }
  }

  for (const [packageName, references] of sortedEntries(offenders)) {
    section.add(
      `${packageName}: 主进程源码值导入尚未登记打包归属；请在 ${ManifestFilePath} 或 ` +
        `${NativeEsmManifestFilePath} 中明确登记，类型引用使用 import type。`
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
  bundled: ReadonlySet<string>,
  nativeEsm: ReadonlySet<string>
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
      if (
        !dependency.startsWith(PlatformPackageScope) ||
        bundled.has(dependency) ||
        nativeEsm.has(dependency)
      )
        continue
      addOffender(offenders, dependency, { origin: packageName, specifier: dependency })
    }
  }

  for (const [packageName, references] of sortedEntries(offenders)) {
    const dependents = references.map((reference) => reference.origin).join(' / ')
    section.add(
      `${packageName}: 内联包 ${dependents} 声明的传递依赖尚未登记；` +
        `请在 ${ManifestFilePath} 或 ${NativeEsmManifestFilePath} 中明确打包归属。`
    )
  }
}

/** 按语法树读取运行时平台引用，忽略注释、字符串和已擦除的类型引用。 */
function collectRuntimeReferences(file: string, source: string): readonly RuntimeReference[] {
  const references: RuntimeReference[] = []
  const parsed = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const add = (kind: RuntimeReference['kind'], expression: ts.Node | undefined): void => {
    if (
      expression &&
      ts.isStringLiteralLike(expression) &&
      expression.text.startsWith(PlatformPackageScope)
    )
      references.push({ kind, specifier: expression.text })
  }
  const visit = (node: ts.Node): void => {
    if (ts.isImportDeclaration(node)) {
      const clause = node.importClause
      const named = clause?.namedBindings
      const erased =
        clause?.isTypeOnly ||
        (!clause?.name &&
          named &&
          ts.isNamedImports(named) &&
          named.elements.length > 0 &&
          named.elements.every((item) => item.isTypeOnly))
      if (!erased) add('static', node.moduleSpecifier)
    } else if (ts.isExportDeclaration(node)) {
      const clause = node.exportClause
      const erased =
        node.isTypeOnly ||
        (clause &&
          ts.isNamedExports(clause) &&
          clause.elements.length > 0 &&
          clause.elements.every((item) => item.isTypeOnly))
      if (!erased) add('static', node.moduleSpecifier)
    } else if (
      ts.isImportEqualsDeclaration(node) &&
      !node.isTypeOnly &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      add('require', node.moduleReference.expression)
    } else if (ts.isCallExpression(node)) {
      const target = node.expression
      if (target.kind === ts.SyntaxKind.ImportKeyword) add('dynamic', node.arguments[0])
      else if (
        (ts.isIdentifier(target) && target.text === 'require') ||
        (ts.isPropertyAccessExpression(target) && target.name.text === 'require')
      )
        add('require', node.arguments[0])
    }
    ts.forEachChild(node, visit)
  }
  visit(parsed)
  return references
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
