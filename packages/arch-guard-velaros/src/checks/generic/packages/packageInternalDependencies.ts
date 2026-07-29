import { defineCheck } from '@velaros-ai/arch-guard/plugin'
import { collectFiles } from '@velaros-ai/arch-guard/plugin'
import { extractImports } from '@velaros-ai/arch-guard/plugin'
import { toRelativePosix } from '@velaros-ai/arch-guard/plugin'

import { isStringArray, readOption } from '../_helpers'

import {
  collectAllDependencyNames,
  discoverPackages,
  getPackageNameOfSpecifier,
  manifestSupportsSpecifier,
} from './_packageJson'

/**
 * 通用规则：monorepo 内部包之间的依赖契约。
 *
 * 对每个被发现的包：
 *  - 源码中 `import "@scope/other"` 时，"@scope/other" 必须存在于 dependencies 中。
 *  - 该 specifier 必须被目标包 exports 实际暴露（避免越过 entry 直接 reach in）。
 *  - 不允许 import 自己（除非用 alias）。
 *
 * options:
 *   - `packagesDir`: 默认 `packages`。
 *   - `internalScope`: 内部包前缀，如 `@velaros/`；不限定时检查所有 monorepo 内部包。
 *   - `allowSelfImport`: 默认 false。
 */
const packageInternalDependencies = defineCheck({
  id: 'packages/internal-dependencies',
  title: 'Package Internal Dependencies',
  description: '检查内部包互相 import 时的 dependencies 声明 + exports 覆盖关系。',
  verifies: [
    '源码中 import 内部包时必须声明在 dependencies / devDependencies / peerDependencies。',
    'import 的 specifier 必须被目标包 exports 暴露。',
    '禁止 import 自身（除非允许）。',
  ],
  tags: ['packages', 'imports'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const packagesDir =
      typeof context.options.packagesDir === 'string' ? context.options.packagesDir : 'packages'
    const internalScope =
      typeof context.options.internalScope === 'string' ? context.options.internalScope : null
    const allowSelfImport = context.options.allowSelfImport === true
    const allowedPackages = new Set(readOption(context, 'allowedPackages', [] as readonly string[], isStringArray))

    const packages = discoverPackages(context, packagesDir).filter(
      (pkg) => !allowedPackages.has(pkg.packageName)
    )
    if (packages.length === 0) return

    const byName = new Map(packages.map((pkg) => [pkg.packageName, pkg] as const))
    const allowedScope = (name: string) => (internalScope ? name.startsWith(internalScope) : byName.has(name))

    const dependencySection = report.section('Missing internal dependency declarations')
    const exportsSection = report.section('Internal imports not covered by exports')
    const selfSection = report.section('Self-import')

    for (const pkg of packages) {
      if (!pkg.srcDir) continue
      const sourceFiles = collectFiles(pkg.srcDir, new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs']))
      const declaredDependencies = collectAllDependencyNames(pkg.manifest)

      for (const file of sourceFiles) {
        const source = context.cache.readSource(file)
        for (const specifier of extractImports(source)) {
          const targetName = getPackageNameOfSpecifier(specifier)
          if (!targetName || !allowedScope(targetName)) continue
          if (!allowSelfImport && targetName === pkg.packageName) {
            selfSection.add({
              ruleId: 'self-import',
              message: `${toRelativePosix(context.rootDir, file)} imports its own package "${specifier}". Use a relative path instead.`,
              file: toRelativePosix(context.rootDir, file),
              fingerprintInput: `${pkg.packageName}::self::${specifier}`,
            })
            continue
          }
          if (!declaredDependencies.has(targetName)) {
            dependencySection.add({
              ruleId: 'missing-dependency',
              message: `${pkg.packageName} imports "${specifier}" but ${targetName} is not declared in dependencies.`,
              file: toRelativePosix(context.rootDir, file),
              suggestion: `Add "${targetName}" to dependencies in ${toRelativePosix(context.rootDir, pkg.packageJsonPath)}.`,
              fingerprintInput: `${pkg.packageName}::dep::${targetName}`,
            })
          }
          const target = byName.get(targetName)
          if (target && !manifestSupportsSpecifier(target.manifest, specifier)) {
            exportsSection.add({
              ruleId: 'specifier-not-exported',
              message: `${pkg.packageName} imports "${specifier}" but ${targetName} does not expose this sub-path via exports.`,
              file: toRelativePosix(context.rootDir, file),
              suggestion: `Add an exports entry for "${specifier}" in ${toRelativePosix(context.rootDir, target.packageJsonPath)}.`,
              fingerprintInput: `${pkg.packageName}::exports::${specifier}`,
            })
          }
        }
      }
    }
  },
})

export { packageInternalDependencies }
