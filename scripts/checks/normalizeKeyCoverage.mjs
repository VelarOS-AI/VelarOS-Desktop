#!/usr/bin/env node
// 用途：检查归一化器（normalize* 函数）返回的对象字面量是否穷举了其声明返回类型的字段集。
//
// 为什么必须开：`folders.json` 的 `normalizeEntry` 曾经漏写 `memberExecutionBindings`——
// 白名单式归一化 + 上游可选字段 = 编译期完全静默的数据丢失：写一次盘该字段就永久消失，
// 连带打断执行体路由、新绑定安全校验、关门清场三条链，四个消费者没有一个会尖叫。
// 「归一化器是反腐层，必须对字段集穷举负责」这件事只能靠机械门强制，不能靠人记得。
//
// 判据：
//  ① 只看名字以 normalize 开头、**且写了显式返回类型**的函数（含方法、箭头函数）；
//  ② 返回类型剥掉 Nullable / LooseOptional / Promise / Readonly / `| null` / `| undefined`
//     之后要解析到一个 interface 或对象字面量 type alias——本仓源码和依赖包的 `.d.ts` 都跟进去解
//     （S1 那个字段就住在 `@velaros-ai/velaros/agent` 的 d.ts 里，只扫本仓等于扫不到病灶）；解析不到就
//     跳过，宁可漏报不误报；
//  ③ 函数体里**直接** return 的对象字面量，其顶层键集必须覆盖该类型的全部字段（含可选字段）；
//     带 spread（`...rest`）或计算键的字面量视为无法静态判定，跳过；
//  ④ 确实要丢弃某字段时，在函数体内写
//     `// normalize-drop: <字段名>[, <字段名>...] -- <原因>`
//     显式豁免（理由必填，空理由不算数）。
//
// 存量以 scripts/checks/normalizeKeyCoverage.baseline.json 逐条冻结（棘轮：只准缩小，新增即红）。
// 清理完存量后跑 `bun run scripts:run check:normalize-keys:update` 收紧基线。
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

import { readSourceAliases } from '../build/sourceAliases.mjs'
import { TypecheckPartitions } from '../typecheck/partitions.mjs'

const SCRIPT_DIR = resolve(fileURLToPath(import.meta.url), '..')
const ROOT_DIR = resolve(SCRIPT_DIR, '../..')
const SCAN_ROOTS = ['src', 'packages']
const BASELINE_PATH = resolve(SCRIPT_DIR, 'normalizeKeyCoverage.baseline.json')
const SOURCE_EXTENSIONS = new Set(['.ts', '.tsx'])
const EXCLUDED_DIRECTORY_NAMES = new Set([
  'artifacts',
  'node_modules',
  'dist',
  'build',
  'coverage',
  '__tests__',
  'tests',
  'test',
  'fixtures',
  'fixture',
  'mocks',
  'mock',
  'generated',
])
// 这些包装类型只是把「可能没有」编码进类型，字段集应当穿透它们继续比对。
const TRANSPARENT_TYPE_WRAPPERS = new Set([
  'Nullable',
  'LooseOptional',
  'Promise',
  'Readonly',
  'Required',
  'Awaited',
  'NonNullable',
])
const NORMALIZE_DROP_PATTERN = /\/\/\s*normalize-drop:\s*([^\n]*)/gu
const MaxReExportHops = 8
const shouldUpdateBaseline = process.argv.slice(2).includes('--update')

function toPosix(filePath) {
  return relative(ROOT_DIR, filePath).split(sep).join('/')
}

/** 各类型检查分区的源码别名合成一张表（绝对路径），主进程与渲染进程的别名都要能跟进去。 */
function loadPathAliases() {
  const aliases = TypecheckPartitions.flatMap((partition) =>
    readSourceAliases(resolve(ROOT_DIR, partition.config))
  )
  return Object.fromEntries(
    aliases.map(({ specifier, wildcard, target }) =>
      wildcard ? [`${specifier}/*`, [`${target}/*`]] : [specifier, [target]]
    )
  )
}

// 与类型检查同款解析（bundler + 源码别名），否则 `@shared/*` 与 `@velaros-ai/*` 的类型一个都跟不进去。
const CompilerOptions = {
  allowJs: false,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  paths: loadPathAliases(),
}
const ModuleResolutionCache = ts.createModuleResolutionCache(ROOT_DIR, (value) => value)

function collectSourceFiles(directory, results = []) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    if (entry.name.startsWith('.')) continue
    const fullPath = resolve(directory, entry.name)

    if (entry.isDirectory()) {
      if (EXCLUDED_DIRECTORY_NAMES.has(entry.name)) continue
      collectSourceFiles(fullPath, results)
      continue
    }

    if (entry.name.endsWith('.d.ts')) continue
    if (/\.(?:test|spec)\.tsx?$/u.test(entry.name)) continue
    if (SOURCE_EXTENSIONS.has(entry.name.slice(entry.name.lastIndexOf('.')))) results.push(fullPath)
  }

  return results
}

const parsedFileCache = new Map()

function parseFile(filePath) {
  if (parsedFileCache.has(filePath)) return parsedFileCache.get(filePath)

  let sourceFile = null
  try {
    sourceFile = ts.createSourceFile(
      filePath,
      readFileSync(filePath, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
    )
  } catch {
    // 读不到（软链断裂 / 权限）等于解析不到类型：跳过而不是当成「零字段」放行。
    sourceFile = null
  }

  parsedFileCache.set(filePath, sourceFile)
  return sourceFile
}

function resolveModuleFile(specifier, containingFile) {
  const resolved = ts.resolveModuleName(
    specifier,
    containingFile,
    CompilerOptions,
    ts.sys,
    ModuleResolutionCache
  )
  return resolved.resolvedModule?.resolvedFileName ?? null
}

/** 文件内 `import { A as B } from 'mod'` → B ⇒ { specifier: 'mod', exportedName: 'A' }。 */
const importIndexCache = new Map()

function getImportIndex(sourceFile) {
  if (importIndexCache.has(sourceFile)) return importIndexCache.get(sourceFile)

  const index = new Map()
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement)) continue
    if (!ts.isStringLiteral(statement.moduleSpecifier)) continue
    const namedBindings = statement.importClause?.namedBindings
    if (!namedBindings || !ts.isNamedImports(namedBindings)) continue

    for (const element of namedBindings.elements) {
      index.set(element.name.text, {
        exportedName: (element.propertyName ?? element.name).text,
        specifier: statement.moduleSpecifier.text,
      })
    }
  }

  importIndexCache.set(sourceFile, index)
  return index
}

function findLocalTypeDeclaration(sourceFile, typeName) {
  for (const statement of sourceFile.statements) {
    if (
      (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
      statement.name.text === typeName
    )
      return statement
  }
  return null
}

/**
 * 在一个模块文件里找具名导出的类型声明，必要时沿 `export { X } from` / `export * from` 转跳。
 */
function findExportedTypeDeclaration(filePath, typeName, hops = 0, visited = new Set()) {
  if (hops > MaxReExportHops) return null
  const cacheKey = `${filePath}#${typeName}`
  if (visited.has(cacheKey)) return null
  visited.add(cacheKey)

  const sourceFile = parseFile(filePath)
  if (!sourceFile) return null

  const local = findLocalTypeDeclaration(sourceFile, typeName)
  if (local) return { declaration: local, sourceFile }

  for (const statement of sourceFile.statements) {
    if (!ts.isExportDeclaration(statement)) continue
    const specifier = statement.moduleSpecifier
    if (!specifier || !ts.isStringLiteral(specifier)) continue

    if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
      const matched = statement.exportClause.elements.find(
        (element) => element.name.text === typeName
      )
      if (!matched) continue
      const nextFile = resolveModuleFile(specifier.text, filePath)
      if (!nextFile) continue
      return findExportedTypeDeclaration(
        nextFile,
        (matched.propertyName ?? matched.name).text,
        hops + 1,
        visited
      )
    }

    if (!statement.exportClause) {
      const nextFile = resolveModuleFile(specifier.text, filePath)
      if (!nextFile) continue
      const found = findExportedTypeDeclaration(nextFile, typeName, hops + 1, visited)
      if (found) return found
    }
  }

  // 本地导入再导出（`import type { X } from 'mod'; export type { X }` 的常见写法）。
  const imported = getImportIndex(sourceFile).get(typeName)
  if (imported) {
    const nextFile = resolveModuleFile(imported.specifier, filePath)
    if (nextFile)
      return findExportedTypeDeclaration(nextFile, imported.exportedName, hops + 1, visited)
  }

  return null
}

/** 全仓唯一同名类型索引：同名重复直接作废（歧义时宁可跳过，也不猜）。 */
const globalTypeIndex = new Map()

function resolveTypeDeclaration(typeName, sourceFile) {
  const local = findLocalTypeDeclaration(sourceFile, typeName)
  if (local) return { declaration: local, sourceFile }

  const imported = getImportIndex(sourceFile).get(typeName)
  if (imported) {
    const moduleFile = resolveModuleFile(imported.specifier, sourceFile.fileName)
    if (moduleFile) {
      const found = findExportedTypeDeclaration(moduleFile, imported.exportedName)
      if (found) return found
    }
    // 明确从别处导入但跟不进去：不要退回同名猜测。
    return null
  }

  return globalTypeIndex.get(typeName) ?? null
}

/** 剥掉透明包装与 `| null` / `| undefined`，取出真正承载字段集的那个具名类型。 */
function unwrapNamedTypeReference(typeNode) {
  if (!typeNode) return null

  if (ts.isParenthesizedTypeNode(typeNode)) return unwrapNamedTypeReference(typeNode.type)

  if (ts.isUnionTypeNode(typeNode)) {
    const meaningful = typeNode.types.filter(
      (member) =>
        member.kind !== ts.SyntaxKind.UndefinedKeyword &&
        !(ts.isLiteralTypeNode(member) && member.literal.kind === ts.SyntaxKind.NullKeyword)
    )
    if (meaningful.length !== 1) return null
    return unwrapNamedTypeReference(meaningful[0])
  }

  if (!ts.isTypeReferenceNode(typeNode) || !ts.isIdentifier(typeNode.typeName)) return null

  const typeName = typeNode.typeName.text
  if (TRANSPARENT_TYPE_WRAPPERS.has(typeName)) {
    const [argument] = typeNode.typeArguments ?? []
    return argument ? unwrapNamedTypeReference(argument) : null
  }

  // 带类型参数的具名类型（泛型实例化）无法只靠语法判定字段集，跳过。
  if (typeNode.typeArguments && typeNode.typeArguments.length > 0) return null
  return typeName
}

function collectTypeLiteralMemberNames(members) {
  const names = []
  for (const member of members) {
    if (ts.isIndexSignatureDeclaration(member)) return null
    if (!ts.isPropertySignature(member)) continue
    if (!member.name || !(ts.isIdentifier(member.name) || ts.isStringLiteral(member.name)))
      return null
    names.push(member.name.text)
  }
  return names
}

/** 收集一个类型的顶层属性名；只要有一环判不了就返回 null（宁可跳过整条，不报半张字段表）。 */
function collectDeclaredPropertyNames(resolved, seen = new Set()) {
  if (!resolved) return null
  const { declaration, sourceFile } = resolved
  if (seen.has(declaration)) return null
  seen.add(declaration)

  if (declaration.typeParameters && declaration.typeParameters.length > 0) return null

  if (ts.isInterfaceDeclaration(declaration)) {
    const own = collectTypeLiteralMemberNames(declaration.members)
    if (!own) return null
    const names = [...own]

    for (const heritage of declaration.heritageClauses ?? []) {
      for (const expression of heritage.types) {
        if (!ts.isIdentifier(expression.expression)) return null
        const parent = collectDeclaredPropertyNames(
          resolveTypeDeclaration(expression.expression.text, sourceFile),
          seen
        )
        // 父接口解析不到 = 字段集不完整，整条跳过而不是漏报成「全覆盖」。
        if (!parent) return null
        names.push(...parent)
      }
    }

    return names
  }

  if (!ts.isTypeAliasDeclaration(declaration)) return null

  const aliasTarget = declaration.type
  if (ts.isTypeLiteralNode(aliasTarget)) return collectTypeLiteralMemberNames(aliasTarget.members)

  if (ts.isIntersectionTypeNode(aliasTarget)) {
    const names = []
    for (const part of aliasTarget.types) {
      if (ts.isTypeLiteralNode(part)) {
        const partNames = collectTypeLiteralMemberNames(part.members)
        if (!partNames) return null
        names.push(...partNames)
        continue
      }
      const partTypeName = unwrapNamedTypeReference(part)
      if (!partTypeName) return null
      const partNames = collectDeclaredPropertyNames(
        resolveTypeDeclaration(partTypeName, sourceFile),
        seen
      )
      if (!partNames) return null
      names.push(...partNames)
    }
    return names
  }

  const aliasTypeName = unwrapNamedTypeReference(aliasTarget)
  if (!aliasTypeName) return null
  return collectDeclaredPropertyNames(resolveTypeDeclaration(aliasTypeName, sourceFile), seen)
}

/** 取函数体内直接 return 的对象字面量（不下钻嵌套函数）。 */
function collectDirectReturnedObjectLiterals(body) {
  if (!body) return []
  if (!ts.isBlock(body)) return ts.isObjectLiteralExpression(body) ? [body] : []

  const literals = []

  const visit = (node) => {
    if (
      ts.isFunctionDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node) ||
      ts.isClassDeclaration(node) ||
      ts.isMethodDeclaration(node)
    )
      return

    if (ts.isReturnStatement(node) && node.expression) {
      let expression = node.expression
      while (ts.isParenthesizedExpression(expression)) expression = expression.expression
      if (ts.isObjectLiteralExpression(expression)) literals.push(expression)
    }

    ts.forEachChild(node, visit)
  }

  ts.forEachChild(body, visit)
  return literals
}

/** 对象字面量的顶层键集；含 spread 或计算键时返回 null（无法静态判定）。 */
function collectObjectLiteralKeys(objectLiteral) {
  const keys = new Set()

  for (const property of objectLiteral.properties) {
    if (ts.isSpreadAssignment(property)) return null
    if (!property.name) return null
    if (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name)) {
      keys.add(property.name.text)
      continue
    }
    return null
  }

  return keys
}

/** 解析函数体里的 `// normalize-drop: <字段>[, <字段>] -- <原因>` 豁免。 */
function collectDroppedFieldNames(functionText) {
  const dropped = new Set()
  NORMALIZE_DROP_PATTERN.lastIndex = 0

  for (const match of functionText.matchAll(NORMALIZE_DROP_PATTERN)) {
    const [fieldsPart, ...reasonParts] = match[1].split('--')
    const reason = reasonParts.join('--').trim()
    // 理由必填：没有理由的豁免等于没有豁免。
    if (!reason) continue
    for (const field of fieldsPart.split(',')) {
      const name = field.trim()
      if (name) dropped.add(name)
    }
  }

  return dropped
}

function getFunctionName(node) {
  const parent = node.parent
  if (parent && ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name))
    return parent.name.text
  if (parent && ts.isPropertyDeclaration(parent) && parent.name && ts.isIdentifier(parent.name))
    return parent.name.text
  if (node.name && ts.isIdentifier(node.name)) return node.name.text
  return null
}

function isNormalizerName(name) {
  return !!name && /^normalize[A-Z0-9_]/u.test(name)
}

const sourceFilePaths = SCAN_ROOTS.flatMap((root) =>
  collectSourceFiles(resolve(ROOT_DIR, root))
).sort((a, b) => toPosix(a).localeCompare(toPosix(b)))

const scannedSourceFiles = sourceFilePaths
  .map((filePath) => parseFile(filePath))
  .filter((sourceFile) => !!sourceFile)

const ambiguousTypeNames = new Set()
for (const sourceFile of scannedSourceFiles) {
  for (const statement of sourceFile.statements) {
    if (!ts.isInterfaceDeclaration(statement) && !ts.isTypeAliasDeclaration(statement)) continue
    const name = statement.name.text
    if (globalTypeIndex.has(name)) {
      ambiguousTypeNames.add(name)
      continue
    }
    globalTypeIndex.set(name, { declaration: statement, sourceFile })
  }
}
for (const name of ambiguousTypeNames) globalTypeIndex.delete(name)

const violations = []

for (const sourceFile of scannedSourceFiles) {
  const visit = (node) => {
    const isFunctionLike =
      ts.isFunctionDeclaration(node) ||
      ts.isMethodDeclaration(node) ||
      ts.isFunctionExpression(node) ||
      ts.isArrowFunction(node)

    if (isFunctionLike) {
      const name = getFunctionName(node)
      const typeName = isNormalizerName(name) ? unwrapNamedTypeReference(node.type) : null
      const declaredNames = typeName
        ? collectDeclaredPropertyNames(resolveTypeDeclaration(typeName, sourceFile))
        : null

      if (declaredNames && declaredNames.length > 0) {
        const droppedFields = collectDroppedFieldNames(node.getText(sourceFile))

        for (const objectLiteral of collectDirectReturnedObjectLiterals(node.body)) {
          const literalKeys = collectObjectLiteralKeys(objectLiteral)
          if (!literalKeys) continue

          const missing = [
            ...new Set(
              declaredNames.filter(
                (declaredName) => !literalKeys.has(declaredName) && !droppedFields.has(declaredName)
              )
            ),
          ].sort()
          if (missing.length === 0) continue

          const { line } = sourceFile.getLineAndCharacterOfPosition(objectLiteral.getStart())
          violations.push(
            `${toPosix(sourceFile.fileName)}:${line + 1}: ${name} 返回的对象漏了 ` +
              `${typeName} 的字段 ${missing.join(', ')}`
          )
        }
      }
    }

    ts.forEachChild(node, visit)
  }

  ts.forEachChild(sourceFile, visit)
}

violations.sort((a, b) => a.localeCompare(b))

if (shouldUpdateBaseline) {
  writeFileSync(BASELINE_PATH, `${JSON.stringify({ violations }, null, 2)}\n`, 'utf8')
  console.log(`OK: 已把 ${violations.length} 条归一化漏字段写入 ${toPosix(BASELINE_PATH)}。`)
  process.exit(0)
}

let baseline = []
try {
  baseline = JSON.parse(readFileSync(BASELINE_PATH, 'utf8')).violations ?? []
} catch {
  // 基线读不到就当零基线硬门（首次引入 / 文件被删）；不静默回落成「全部豁免」。
  baseline = []
}

const baselineSet = new Set(baseline)
const currentSet = new Set(violations)
const newViolations = violations.filter((violation) => !baselineSet.has(violation))
const clearedViolations = baseline.filter((violation) => !currentSet.has(violation))

if (newViolations.length > 0) {
  console.error(
    `normalizeKeyCoverage 探针失败：新增 ${newViolations.length} 条归一化漏字段（棘轮只准缩小）。`
  )
  for (const violation of newViolations) console.error(`  - ${violation}`)
  console.error(
    '请在返回对象里补齐字段；确实要丢弃时在函数体内写' +
      ' `// normalize-drop: <字段名> -- <原因>`（理由必填）。'
  )
  process.exit(1)
}

if (clearedViolations.length > 0) {
  console.log(
    `normalizeKeyCoverage: 已清理 ${clearedViolations.length} 条存量，` +
      '请跑 `bun run scripts:run check:normalize-keys:update` 收紧基线。'
  )
}

console.log(
  `OK: normalizeKeyCoverage 无新增漏字段（扫描 ${scannedSourceFiles.length} 个源文件，` +
    `存量基线 ${baseline.length} 条）。`
)
