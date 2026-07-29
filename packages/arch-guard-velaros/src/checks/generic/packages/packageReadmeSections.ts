import { existsSync, readFileSync } from 'node:fs'

import { defineCheck } from '@velaros-ai/arch-guard/plugin'
import { toRelativePosix } from '@velaros-ai/arch-guard/plugin'

import { isStringArray, readOption } from '../_helpers'

import { discoverPackages } from './_packageJson'

/**
 * 通用规则：包 README 必须包含一组必备章节。
 *
 * options:
 *   - `packagesDir`: monorepo 包目录，默认 `packages`。
 *   - `requireSections`: 章节标题列表（如 `["## Responsibility","## Public Imports","## Boundary"]`）。
 *   - `allowedPackages`: 白名单包名。
 */
const packageReadmeSections = defineCheck({
  id: 'packages/readme-sections',
  title: 'Package README Sections',
  description: '要求每个 package 的 README.md 包含一组职责/边界类必备章节。',
  verifies: [
    '每个 package 必须存在 README.md。',
    'README 必须包含 options.requireSections 中的每个章节标题。',
  ],
  tags: ['packages', 'docs'],
  defaultSeverity: 'warning',
  run({ context, report }) {
    const packagesDir =
      typeof context.options.packagesDir === 'string' ? context.options.packagesDir : 'packages'
    const requireSections = readOption(
      context,
      'requireSections',
      [] as readonly string[],
      isStringArray
    )
    if (requireSections.length === 0) return

    const allowed = new Set(readOption(context, 'allowedPackages', [] as readonly string[], isStringArray))
    const section = report.section('README required sections')

    for (const pkg of discoverPackages(context, packagesDir)) {
      if (allowed.has(pkg.packageName)) continue
      const relativePackage = toRelativePosix(context.rootDir, pkg.packageDir)
      if (!pkg.readmePath || !existsSync(pkg.readmePath)) {
        section.add({
          ruleId: 'missing-readme',
          message: `${relativePackage}: missing README.md.`,
          file: relativePackage,
          fingerprintInput: `${relativePackage}::missing-readme`,
        })
        continue
      }
      const source = readFileSync(pkg.readmePath, 'utf-8')
      for (const required of requireSections) {
        if (!source.includes(required)) {
          section.add({
            ruleId: 'missing-section',
            message: `${relativePackage}/README.md: missing section "${required}".`,
            file: toRelativePosix(context.rootDir, pkg.readmePath),
            fingerprintInput: `${relativePackage}::missing-section::${required}`,
          })
        }
      }
    }
  },
})

export { packageReadmeSections }
