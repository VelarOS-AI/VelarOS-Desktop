import ts from 'typescript'

import { defineCheck } from '@velaros/arch-guard'
import { deleteLineAt } from '@velaros/arch-guard/plugin'

import { getCachedSourceFile, lineOf, toRelative, walk } from './_shared'

const Specifiers = new Set(['@velaros/core/extensions', '@shared/extensions'])

/** 仅允许在这些文件内出现上述 specifier（含 re-export from）。 */
const AllowlistedCanonicalPath = new Set([
  'apps/desktop/src/main/index.ts',
  'apps/desktop/src/main/workspace/workbench/LanguageServiceWorker.ts',
  'apps/desktop/src/renderer/src/main.tsx',
  'apps/desktop/src/renderer/src/main.component-library.tsx',
  'apps/desktop/src/shared/extensions.ts',
])

function isAllowlisted(relativePath: string): boolean {
  if (AllowlistedCanonicalPath.has(relativePath)) return true

  return false
}

/**
 * 禁止桌面 src 业务源码 side-effect 导入 `@velaros/core/extensions` 与 `@shared/extensions`。
 * packages 是独立包边界，不参与这条桌面入口装载约束。
 */
const forbidManualCoreExtensionsImport = defineCheck({
  id: 'velaros/code-style/forbid-manual-core-extensions-import',
  title: 'Forbid manual core extensions imports',
  description:
    '禁止在 src 普通业务文件中 import `@velaros/core/extensions` 或 `@shared/extensions`；由各进程应用入口或 `apps/desktop/src/shared/extensions` 统一加载。',
  verifies: [
    '除白名单路径外，AST 中的 import / export-from 不得使用 @velaros/core/extensions、@shared/extensions',
  ],
  tags: ['code-style', 'imports', 'architecture'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const extensions = new Set(['.ts', '.tsx', '.js', '.mjs', '.cjs', '.jsx'])
    const collected = context.files.collect(['apps/desktop/src'], extensions)
    const section = report.section('Manual core extensions import')

    for (const absolutePath of collected) {
      const relativePath = toRelative(context, absolutePath)
      if (isAllowlisted(relativePath)) {
        continue
      }

      const info = { absolutePath, relativePath }
      const sourceFile = getCachedSourceFile(context, info)

      walk(sourceFile, (node) => {
        if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) return

        const mod = node.moduleSpecifier
        if (!mod || !ts.isStringLiteral(mod)) return

        const spec = mod.text
        if (!Specifiers.has(spec)) return

        const line = lineOf(sourceFile, mod)
        const isSideEffectOnly =
          ts.isImportDeclaration(node) && node.importClause === undefined
        section.add({
          ruleId: 'manual-core-extensions-import',
          file: relativePath,
          line,
          message: `${relativePath}:${line}: 禁止在此文件导入 "${spec}" — 扩展应由 apps/desktop/src/main/index.ts、apps/desktop/src/renderer/src/main.tsx 或经 apps/desktop/src/shared/extensions 唯一入口装载。`,
          fingerprintInput: `${relativePath}::${spec}`,
          suggestion: `删除该 import；宿主进程入口应先完成扩展装载。`,
          ...(isSideEffectOnly
            ? {
                fixStartOffset: mod.getFullStart(),
                applyFix: (fixCtx) => {
                  const text = fixCtx.readTextFile(relativePath)
                  const next = deleteLineAt(text, line)
                  fixCtx.writeTextFile(relativePath, next)
                },
              }
            : {}),
        })
      })
    }
  },
})

export { forbidManualCoreExtensionsImport }
