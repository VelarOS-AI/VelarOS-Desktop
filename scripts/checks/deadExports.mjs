#!/usr/bin/env bun
// 用途：死导出（只在本文件内用却 export 的类型 / 常量 / 函数）零容忍硬门。
//
// 2026-08-21 已把历史存量清零并删除名单基线；从此任何新死导出直接报错。
//
// 判定：某个 export 名字在**除自身文件外的任何仓内源码**里都不出现（标识符级全文索引），
// 即视为死导出。方向是保守的——只要别处出现过同名标识符就算活的，宁可漏判不可误伤。
// 扫描面：renderer、main、shared、IPC 契约、arch-guard 工具包与 scripts；使用面索引覆盖 git 管着的全仓文件（含 packages / scripts / tests）。
//
// 使用面索引刻意不剥注释，方向保持保守：注释里提到同名标识符只会漏报，不会误删公开面。
//
// 逃生门：确有理由对外暴露（预留给下一批接线、被非源码消费等）就在导出行或其上一行写
// `// check:dead-export-ok <原因>`，与 arch-guard:silent-catch-ok 同形。
//
// 覆盖点：
//  ① 导出名采集：function / class / const|let|var / type|interface / enum / `export { a as b }`；
//  ② 使用面索引：git 管着的全部 .ts/.tsx/.mjs/.js/.cjs 的标识符表（被忽略的本地文件不算），自身文件不计；
//  ③ 零基线硬门：发现任意条目即红；`--fix` 可去掉探针已证明多余的命名 export。
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { extname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

const SCRIPT_DIR = resolve(fileURLToPath(import.meta.url), '..')
const ROOT_DIR = resolve(SCRIPT_DIR, '../..')

const ScanRoots = [
  'src/renderer/src',
  'src/main',
  'src/shared',
  'packages/ipc/src',
  'packages/arch-guard-velaros/src',
  'scripts',
]
const ScanExtensions = new Set(['.ts', '.tsx', '.mjs'])
const UsageExtensions = new Set(['.ts', '.tsx', '.mjs', '.js', '.cjs'])
const SkipDirectoryNames = new Set([
  'artifacts',
  'build',
  'dist',
  'node_modules',
  'runs',
  'tmp',
  'vendor',
])
const ExemptionMarker = 'check:dead-export-ok'

const shouldFix = process.argv.includes('--fix')
const scopePrefixArgumentIndex = process.argv.indexOf('--scope-prefix')
const fixScopePrefix =
  scopePrefixArgumentIndex >= 0 ? process.argv[scopePrefixArgumentIndex + 1] : undefined

function toPosix(filePath) {
  return relative(ROOT_DIR, filePath).split(sep).join('/')
}

/**
 * 仓库里的文件：git 已跟踪的，加上还没提交、也没被忽略的新文件。本地被忽略的草稿、旧构建产物与
 * `.claude` 下的 worktree 都不算——否则同一份代码在干净 clone 里和本机上判出两种结果。
 */
function listRepositoryFiles(extensions, prefixes = ['']) {
  const output = execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard'],
    {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    }
  )
  return output
    .split('\0')
    .filter(
      (path) =>
        path &&
        extensions.has(extname(path)) &&
        prefixes.some((prefix) => path.startsWith(prefix)) &&
        !path
          .split('/')
          .some((segment) => segment.startsWith('.') || SkipDirectoryNames.has(segment))
    )
    .map((path) => resolve(ROOT_DIR, path))
    .filter((path) => existsSync(path))
}

const IdentifierPattern = /[A-Za-z_$][\w$]*/gu

/** 仅修改真实顶层命名导出；同一变量声明中有现役导出时交由作者拆分。 */
function fixDeadExports(entries, scopePrefix) {
  let fixedNames = 0
  let fixedFiles = 0
  const unresolved = []
  for (const [file, names] of Object.entries(entries)) {
    if (scopePrefix && !file.startsWith(scopePrefix)) continue
    const absolutePath = resolve(ROOT_DIR, file)
    const source = readFileSync(absolutePath, 'utf8')
    const { sourceFile, declarations } = collectExportedNames(source, absolutePath)
    const targets = new Set(names)
    const pending = new Set(names)
    const edits = []
    for (const { statement, exportedNames } of declarations) {
      if (!exportedNames.some((name) => targets.has(name))) continue
      if (ts.isExportDeclaration(statement)) {
        const kept = statement.exportClause.elements.filter(
          (element) => !targets.has(element.name.text)
        )
        const replacement = kept.length
          ? ts
              .createPrinter()
              .printNode(
                ts.EmitHint.Unspecified,
                ts.factory.updateNamedExports(statement.exportClause, kept),
                sourceFile
              )
          : ''
        edits.push(
          kept.length
            ? {
                start: statement.exportClause.getStart(sourceFile),
                end: statement.exportClause.end,
                replacement,
              }
            : { start: statement.getStart(sourceFile), end: statement.end, replacement }
        )
      } else {
        if (!exportedNames.every((name) => targets.has(name))) continue
        const modifier = statement.modifiers.find(
          (item) => item.kind === ts.SyntaxKind.ExportKeyword
        )
        edits.push({ start: modifier.getStart(sourceFile), end: modifier.end, replacement: '' })
      }
      for (const name of exportedNames) pending.delete(name)
    }
    if (pending.size) {
      for (const name of pending) unresolved.push(`${file} :: ${name}`)
      continue
    }
    let patched = source
    for (const edit of edits.sort((left, right) => right.start - left.start)) {
      patched = patched.slice(0, edit.start) + edit.replacement + patched.slice(edit.end)
    }
    writeFileSync(absolutePath, patched, 'utf8')
    fixedNames += names.length
    fixedFiles += 1
  }
  if (unresolved.length) {
    throw new Error(
      `deadExports --fix 无法单独移除以下命名导出，请先拆分同一声明：\n${unresolved.join('\n')}`
    )
  }
  return { fixedFiles, fixedNames }
}

function collectBindingNames(binding, names) {
  if (ts.isIdentifier(binding)) {
    names.push(binding.text)
    return
  }
  for (const element of binding.elements) {
    if (ts.isBindingElement(element)) collectBindingNames(element.name, names)
  }
}

/** AST 只采集本模块实际导出，使用面仍保留原来的保守标识符索引。 */
function collectExportedNames(source, filePath) {
  const sourceFile = ts.createSourceFile(filePath, source, ts.ScriptTarget.Latest, true)
  const names = new Map()
  const declarations = []
  for (const statement of sourceFile.statements) {
    const exportedNames = []
    if (ts.isExportDeclaration(statement)) {
      if (
        statement.moduleSpecifier ||
        !statement.exportClause ||
        !ts.isNamedExports(statement.exportClause)
      )
        continue
      for (const element of statement.exportClause.elements) {
        if (ts.isIdentifier(element.name) && element.name.text !== 'default')
          exportedNames.push(element.name.text)
      }
    } else {
      const modifiers = statement.modifiers ?? []
      if (
        !modifiers.some((item) => item.kind === ts.SyntaxKind.ExportKeyword) ||
        modifiers.some((item) => item.kind === ts.SyntaxKind.DefaultKeyword)
      )
        continue
      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations)
          collectBindingNames(declaration.name, exportedNames)
      } else if (
        (ts.isFunctionDeclaration(statement) ||
          ts.isClassDeclaration(statement) ||
          ts.isTypeAliasDeclaration(statement) ||
          ts.isInterfaceDeclaration(statement) ||
          ts.isEnumDeclaration(statement)) &&
        statement.name
      ) {
        exportedNames.push(statement.name.text)
      }
    }
    if (!exportedNames.length) continue
    const line = sourceFile.getLineAndCharacterOfPosition(statement.getStart(sourceFile)).line
    for (const name of exportedNames) names.set(name, line)
    declarations.push({ statement, exportedNames })
  }
  return { sourceFile, declarations, names, lines: source.split(/\r?\n/u) }
}

function isExempt(lines, lineIndex) {
  return [lines[lineIndex], lines[lineIndex - 1]].some((line) => line?.includes(ExemptionMarker))
}

function collectIdentifiers(source) {
  const identifiers = new Set()
  IdentifierPattern.lastIndex = 0
  let match
  while ((match = IdentifierPattern.exec(source))) identifiers.add(match[0])
  return identifiers
}

const usageFiles = listRepositoryFiles(UsageExtensions)
const sourceByFile = new Map()
// 标识符 → 出现过它的文件（只留前两个：判「除自身外还有没有人用」不需要更多）。
const ownersByIdentifier = new Map()

for (const file of usageFiles) {
  const source = readFileSync(file, 'utf8')
  sourceByFile.set(file, source)

  for (const identifier of collectIdentifiers(source)) {
    let owners = ownersByIdentifier.get(identifier)
    if (!owners) {
      owners = new Set()
      ownersByIdentifier.set(identifier, owners)
    }
    if (owners.size < 2) owners.add(file)
  }
}

const found = {}

for (const scanRoot of ScanRoots) {
  for (const file of listRepositoryFiles(ScanExtensions, [`${scanRoot}/`])) {
    if (file.endsWith('.d.ts')) continue
    const source = sourceByFile.get(file) ?? readFileSync(file, 'utf8')
    const { names, lines } = collectExportedNames(source, file)
    const dead = []

    for (const [name, lineIndex] of names) {
      const owners = ownersByIdentifier.get(name)
      if (!owners || owners.size !== 1 || !owners.has(file)) continue
      if (isExempt(lines, lineIndex)) continue
      dead.push(name)
    }

    if (dead.length > 0) found[toPosix(file)] = dead.sort()
  }
}

const total = Object.values(found).reduce((sum, names) => sum + names.length, 0)

if (shouldFix) {
  const result = fixDeadExports(found, fixScopePrefix)
  console.log(
    `deadExports: 已去掉 ${result.fixedFiles} 个文件中的 ${result.fixedNames} 个多余命名 export。`
  )
  process.exit(0)
}

if (total > 0) {
  console.error(
    'deadExports 探针失败：存在只在本文件内使用却 export 的名字。' +
      `请运行 \`bun run scripts:run check:dead-exports:fix\` 或让它真的被别处消费；` +
      `确有理由对外暴露就写 \`// ${ExemptionMarker} <原因>\`。`
  )
  for (const [file, names] of Object.entries(found).sort(([a], [b]) => a.localeCompare(b))) {
    for (const name of names) console.error(`  - ${file} :: ${name}`)
  }
  process.exit(1)
}

console.log('OK: deadExports 零基线硬门通过——扫描面内死导出 0 条。')
