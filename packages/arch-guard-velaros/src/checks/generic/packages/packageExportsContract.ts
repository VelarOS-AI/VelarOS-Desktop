import type { CheckReportSection } from '@velaros-ai/arch-guard/plugin'
import { defineCheck } from '@velaros-ai/arch-guard/plugin'
import { toRelativePosix } from '@velaros-ai/arch-guard/plugin'

import { isStringArray, readOption } from '../_helpers'

import { discoverPackages, exportsReferenceSourceFiles, type PackageManifest } from './_packageJson'

/**
 * 通用规则：发布型 package 的 package.json 字段契约。
 *
 * options:
 *   - `packagesDir`: monorepo 包目录，默认 `packages`。
 *   - `requireFields`: 必填字段名列表，默认 `["name","version","main","types","exports"]`。
 *   - `requireFiles`: 是否要求 `files` 字段非空，默认 true。
 *   - `forbidSrcInExports`: 是否禁止 exports 指向 `./src/...`，默认 true。
 *   - `allowedPackages`: 白名单包名（如内部 host 包），跳过部分规则。
 */
const packageExportsContract = defineCheck({
  id: 'packages/exports-contract',
  title: 'Package Exports Contract',
  description: '校验 monorepo 包的发布字段契约（name/version/main/types/exports/files）。',
  verifies: [
    '每个 package.json 必填字段是否存在。',
    'exports 是否引用了源码目录（默认禁止，发布前必须 build）。',
    'files 字段是否非空（避免发布整个仓库）。',
  ],
  tags: ['packages', 'publish'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const packagesDir =
      typeof context.options.packagesDir === 'string' ? context.options.packagesDir : 'packages'
    const requireFields = readOption(context, 'requireFields', ['name', 'version', 'main', 'types', 'exports'] as readonly string[], isStringArray)
    const requireFiles = context.options.requireFiles !== false
    const forbidSrcInExports = context.options.forbidSrcInExports !== false
    const allowed = new Set(readOption(context, 'allowedPackages', [] as readonly string[], isStringArray))

    const packages = discoverPackages(context, packagesDir)
    const fieldsSection = report.section('Required manifest fields')
    const exportsSection = report.section('Exports must not reference src')
    const filesSection = report.section('files field must list publishable contents')

    for (const pkg of packages) {
      if (allowed.has(pkg.packageName)) continue
      const relative = toRelativePosix(context.rootDir, pkg.packageJsonPath)
      checkRequiredFields(pkg.manifest, requireFields, relative, fieldsSection)
      if (forbidSrcInExports && exportsReferenceSourceFiles(pkg.manifest.exports)) {
        exportsSection.add({
          ruleId: 'src-in-exports',
          message: `${relative}: exports must not reference ./src/* (publish built output instead).`,
          file: relative,
          fingerprintInput: `${relative}::src-in-exports`,
        })
      }
      if (requireFiles && (!Array.isArray(pkg.manifest.files) || pkg.manifest.files.length === 0)) {
        filesSection.add({
          ruleId: 'missing-files',
          message: `${relative}: "files" must list publishable directories (e.g. ["dist", "README.md"]).`,
          file: relative,
          fingerprintInput: `${relative}::missing-files`,
        })
      }
    }
  },
})

function checkRequiredFields(
  manifest: PackageManifest,
  required: readonly string[],
  relativePath: string,
  section: CheckReportSection
): void {
  for (const field of required) {
    if (manifest[field] === undefined) {
      section.add({
        ruleId: 'missing-field',
        message: `${relativePath}: missing required field "${field}".`,
        file: relativePath,
        fingerprintInput: `${relativePath}::missing::${field}`,
      })
    }
  }
}

export { packageExportsContract }
