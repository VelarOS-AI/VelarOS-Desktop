import ts from 'typescript'

import { type CheckReportSection, defineCheck } from '@velaros/arch-guard'
import { replaceModuleSpecifierLiterals } from '@velaros/arch-guard/utils'

import { collectCodeStyleFiles, getCachedSourceFile, lineOf, snippetOf, walk } from './_shared'

/** 权威的 JSON 「plain object」读取器 —— 唯一定义克隆入口。 */
const CanonicalUnknownJsonRecordFile = 'packages/core/src/utils/unknownJsonRecord.ts'

/** 渲染进程仅此文件允许直引 `@velaros/core/.../unknownJsonRecord`，并再 export 给业务。 */
const RendererUnknownJsonWhitelist = new Set(['src/renderer/src/utils/index.ts'])

const CoreUnknownJsonRecordSpecifier = '@velaros/core/utils/unknownJsonRecord'

/** 禁止在业务源码里手写与 canonical 模块同名的局部克隆。 */
const ForbiddenDuplicateHelperNames = new Set(['asRecord', 'readRecord'])

/**
 * 强制使用 `packages/core/src/utils/unknownJsonRecord.ts`（及渲染层 `@utils` re-export）解析 `unknown`/JSON，
 * 禁止散落 `function asRecord`/`readRecord` 副本；渲染目录禁止绕过 `@utils` barrel 直引 core。
 */
const canonicalUnknownJsonRecord = defineCheck({
  id: 'velaros/code-style/canonical-unknown-json-record',
  title: 'Canonical unknown JSON record helpers',
  description:
    'JSON payload 收窄与字段读取必须使用 packages/core/utils/unknownJsonRecord；渲染层经由 `src/renderer/src/utils/index.ts` re-export，业务从 `@utils` import。',
  verifies: [
    '除权威文件外，禁止声明名为 asRecord/readRecord 的函数、方法与同名 const 箭头克隆。',
    'src/renderer/src/ 下除 utils/index.ts 外，禁止从 @velaros/core/utils/unknownJsonRecord import（须从 `@utils` 取用 barrel re-export）。',
  ],
  tags: ['code-style', 'json', 'architecture'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Canonical unknown JSON record')
    const rendererPrefix = 'src/renderer/src/'

    for (const info of collectCodeStyleFiles(context)) {
      if (info.relativePath === CanonicalUnknownJsonRecordFile) {
        continue
      }

      const sourceFile = getCachedSourceFile(context, info)

      walk(sourceFile, (node) =>
        reportForbiddenDuplicateDeclarations(section, info.relativePath, sourceFile, node)
      )

      if (info.relativePath.startsWith(rendererPrefix) && !RendererUnknownJsonWhitelist.has(info.relativePath)) {
        walk(sourceFile, (node) =>
          reportRendererCoreDirectImport(section, info.relativePath, sourceFile, node)
        )
      }
    }
  },
})

function reportForbiddenDuplicateDeclarations(
  section: CheckReportSection,
  relativePath: string,
  sourceFile: ts.SourceFile,
  node: ts.Node
): void {
  const name = readForbiddenBoundName(node)
  if (!name) {
    return
  }

  const line = lineOf(sourceFile, node)
  section.add({
    ruleId: 'duplicate-unknown-json-helper',
    file: relativePath,
    line,
    message: `${relativePath}:${line}: local "${name}" duplicates @velaros/core/utils/unknownJsonRecord — import isRecord/readRecord/asRecord from the canonical module instead (${snippetOf(sourceFile, node)}).`,
    fingerprintInput: `${relativePath}::${line}::${name}`,
    suggestion: `Delete this helper and use \`${name}\` from \`@velaros/core/utils/unknownJsonRecord\`, or — in renderer code — import from \`@utils\` (see src/renderer/src/utils/index.ts).`,
  })
}

function reportRendererCoreDirectImport(
  section: CheckReportSection,
  relativePath: string,
  sourceFile: ts.SourceFile,
  node: ts.Node
): void {
  if (!ts.isImportDeclaration(node) || !node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier)) {
    return
  }

  if (node.moduleSpecifier.text !== CoreUnknownJsonRecordSpecifier) {
    return
  }

  const line = lineOf(sourceFile, node)
  section.add({
    ruleId: 'renderer-direct-unknown-json-record-import',
    file: relativePath,
    line,
    message: `${relativePath}:${line}: renderer code must import from "@utils" (utils/index.ts re-export) instead of "${CoreUnknownJsonRecordSpecifier}".`,
    fingerprintInput: `${relativePath}::${line}::direct-core-unknown-json-record`,
    suggestion: `Change the module specifier to "@utils".`,
    fixStartOffset: node.getFullStart(),
    applyFix: (fixCtx) => {
      const text = fixCtx.readTextFile(relativePath)
      const next = replaceModuleSpecifierLiterals(text, CoreUnknownJsonRecordSpecifier, '@utils')
      if (next !== text) fixCtx.writeTextFile(relativePath, next)
    },
  })
}

function readForbiddenBoundName(node: ts.Node): string | undefined {
  if (ts.isFunctionDeclaration(node) && node.name && ts.isIdentifier(node.name)) {
    return ForbiddenDuplicateHelperNames.has(node.name.text) ? node.name.text : undefined
  }

  if (ts.isMethodDeclaration(node) && node.name && ts.isIdentifier(node.name)) {
    return ForbiddenDuplicateHelperNames.has(node.name.text) ? node.name.text : undefined
  }

  if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
    if (!ForbiddenDuplicateHelperNames.has(node.name.text)) {
      return undefined
    }
    if (
      node.initializer &&
      (ts.isArrowFunction(node.initializer) || ts.isFunctionExpression(node.initializer))
    ) {
      return node.name.text
    }
  }

  return undefined
}

export { canonicalUnknownJsonRecord }
