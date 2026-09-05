#!/usr/bin/env node
// 用途：检查 scripts 下每个 JS/MJS 脚本的文件类型、用途说明和运行时依赖边界。
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { extname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

const SCRIPT_DIR = resolve(fileURLToPath(import.meta.url), '..')
const ROOT_DIR = resolve(SCRIPT_DIR, '../..')
const SCRIPTS_DIR = resolve(ROOT_DIR, 'scripts')
const SCRIPT_EXTENSIONS = new Set(['.js', '.mjs'])
const FORBIDDEN_SCRIPT_EXTENSIONS = new Set(['.ts'])
const PURPOSE_COMMENT_PATTERN = /^\/\/\s*用途：\S/u
const CORE_PACKAGE_NAME = '@velaros-ai/core'

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

const FORBIDDEN_RUNTIME_PATTERNS = [
  {
    pattern: new RegExp(escapeRegExp(`${CORE_PACKAGE_NAME}/extensions`), 'u'),
    reason: `不得导入 ${CORE_PACKAGE_NAME}/extensions`,
  },
  {
    pattern: new RegExp(escapeRegExp(`${CORE_PACKAGE_NAME}/src/extensions`), 'u'),
    reason: `不得导入 ${CORE_PACKAGE_NAME}/src/extensions`,
  },
  {
    pattern: /\b(?:String|Number|Array|Boolean|Object)\.prototype\./u,
    reason: '不得直接改写内建原型',
  },
  {
    pattern: /\bglobalThis\./u,
    reason: '不得通过 globalThis 接入全局对象',
  },
  {
    pattern: /\.(?:isEmpty|isNotEmpty|isBlank|isPresent)\b/u,
    reason: '不得依赖 VelarOS 原型扩展属性',
  },
]

// 运行时边界逐文件豁免(必须写清理由,新增豁免走 review):
const RuntimeBoundaryAllowlist = new Map()

function normalizePath(filePath) {
  return relative(ROOT_DIR, filePath).split(sep).join('/')
}

function collectScriptFiles(directory, results = []) {
  if (!existsSync(directory)) return results

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const fullPath = resolve(directory, entry.name)

    if (entry.isDirectory()) {
      collectScriptFiles(fullPath, results)
      continue
    }

    if (
      SCRIPT_EXTENSIONS.has(extname(entry.name)) ||
      FORBIDDEN_SCRIPT_EXTENSIONS.has(extname(entry.name))
    ) {
      results.push(fullPath)
    }
  }

  return results
}

function hasTopPurposeComment(source) {
  const lines = source.split(/\r?\n/u)
  let index = lines[0]?.startsWith('#!') ? 1 : 0

  while (index < lines.length && lines[index].trim() === '') index += 1

  return PURPOSE_COMMENT_PATTERN.test(lines[index]?.trim() ?? '')
}

const scriptFiles = collectScriptFiles(SCRIPTS_DIR).sort((a, b) =>
  normalizePath(a).localeCompare(normalizePath(b))
)

const forbiddenTypeScriptFiles = scriptFiles
  .filter((filePath) => FORBIDDEN_SCRIPT_EXTENSIONS.has(extname(filePath)))
  .map(normalizePath)

const missingPurposeComments = scriptFiles
  .filter((filePath) => SCRIPT_EXTENSIONS.has(extname(filePath)))
  .filter((filePath) => !hasTopPurposeComment(readFileSync(filePath, 'utf8')))

// 语法门：只解析而不执行（脚本大多有顶层副作用，import 进来等于跑一遍）。使用进程内
// TypeScript JS parser，避免 `bun run`/bunx 把 `node` 与 process.execPath 替换成 Bun 后，
// `--check` 被错误当成执行参数并真的启动待检查脚本。
const syntaxErrors = scriptFiles
  .filter((filePath) => SCRIPT_EXTENSIONS.has(extname(filePath)))
  .flatMap((filePath) => {
    const sourceFile = ts.createSourceFile(
      filePath,
      readFileSync(filePath, 'utf8'),
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.JS
    )
    return sourceFile.parseDiagnostics.map((diagnostic) => {
      const position = sourceFile.getLineAndCharacterOfPosition(diagnostic.start ?? 0)
      const message = ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ')
      return `${normalizePath(filePath)}:${position.line + 1}:${position.character + 1}: ${message}`
    })
  })

const runtimeBoundaryViolations = scriptFiles
  .filter((filePath) => SCRIPT_EXTENSIONS.has(extname(filePath)))
  .filter((filePath) => !RuntimeBoundaryAllowlist.has(normalizePath(filePath)))
  .flatMap((filePath) => {
    const source = readFileSync(filePath, 'utf8')
    return FORBIDDEN_RUNTIME_PATTERNS.filter(({ pattern }) => pattern.test(source)).map(
      ({ reason }) => `${normalizePath(filePath)}: ${reason}`
    )
  })

if (forbiddenTypeScriptFiles.length > 0) {
  console.error('以下脚本仍使用 TypeScript；scripts 下只能使用 .js/.mjs：')
  for (const filePath of forbiddenTypeScriptFiles) {
    console.error(`- ${filePath}`)
  }
}

if (missingPurposeComments.length > 0) {
  console.error('以下脚本缺少顶部用途说明：')
  for (const filePath of missingPurposeComments) {
    console.error(`- ${normalizePath(filePath)}`)
  }
}

if (syntaxErrors.length > 0) {
  console.error('以下脚本语法解析失败：')
  for (const violation of syntaxErrors) {
    console.error(`- ${violation}`)
  }
}

if (runtimeBoundaryViolations.length > 0) {
  console.error('以下脚本违反运行时依赖边界：')
  for (const violation of runtimeBoundaryViolations) {
    console.error(`- ${violation}`)
  }
}

if (
  forbiddenTypeScriptFiles.length > 0 ||
  missingPurposeComments.length > 0 ||
  syntaxErrors.length > 0 ||
  runtimeBoundaryViolations.length > 0
) {
  console.error(
    '\n请使用 .js/.mjs，并在 shebang 后或文件首行添加：// 用途：一句话说明这个脚本做什么。'
  )
  process.exit(1)
}

console.log('OK: scripts 下所有 JS/MJS 脚本都符合文件类型、用途说明、语法解析和运行时依赖边界。')
