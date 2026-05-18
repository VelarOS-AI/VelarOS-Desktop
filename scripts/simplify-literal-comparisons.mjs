/**
 * 用 isPresent / Object.is / 布尔简写替换冗余字面量比较；勿再使用 typeof … 'undefined'（已由 arch-guard 禁止）。
 *
 * Run: bun scripts/simplify-literal-comparisons.mjs
 */
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

const RuntimeSourceRoots = [
  'src/main',
  'src/preload',
  'src/renderer/src',
  'src/shared',
  'packages/agent-runtime/src',
  'packages/browser-runtime/src',
  'packages/browser-tools/src',
  'packages/core/src',
  'packages/memory-knowledge/src',
  'packages/model-runtime/src',
  'packages/office-tools/src',
  'packages/system-tools/src',
  'packages/ui-foundation/src',
  'packages/ui-velar/src',
  'packages/workspace-tools/src',
  'packages/workspace/src',
]

const SkipDirNames = new Set(['test', 'tests', '__tests__', 'fixtures', 'fixture', 'mocks', 'mock', 'generated'])

/** @param {string} dir @returns {Generator<string>} */
function* walkTsFiles(dir) {
  if (!fs.existsSync(dir)) return
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name)
    if (ent.isDirectory()) {
      if (SkipDirNames.has(ent.name)) continue
      yield* walkTsFiles(p)
    } else if (ent.isFile() && (ent.name.endsWith('.ts') || ent.name.endsWith('.tsx'))) {
      if (ent.name.endsWith('.d.ts')) continue
      yield p
    }
  }
}

function collectRootSources() {
  /** @type {string[]} */
  const names = []
  for (const rel of RuntimeSourceRoots) {
    const abs = path.join(root, rel)
    for (const f of walkTsFiles(abs)) {
      const r = path.relative(root, f).replaceAll('\\', '/')
      if (/\/(test|tests|__tests__|fixtures?|mocks?)\//.test(r)) continue
      if (r === 'packages/core/src/extensions.ts' || r === 'src/shared/extensions.ts') continue
      if (r === 'packages/arch-guard-velaros/src/checks/code-style/forbidRedundantStrictLiteralComparison.ts') continue
      names.push(f)
    }
  }
  return names
}

/** @param {ts.Type} t */
function unionParts(t) {
  if (t.flags & ts.TypeFlags.Union) return /** @type {ts.UnionType} */ (t).types
  return [t]
}

/** @param {ts.TypeChecker} checker @param {ts.Expression} expr */
function typeMayIncludeNull(checker, expr) {
  for (const p of unionParts(checker.getTypeAtLocation(expr))) {
    if (p.flags & ts.TypeFlags.Null) return true
  }
  return false
}

/** @param {ts.Node} node */
function strictLiteralSide(node) {
  if (node.kind === ts.SyntaxKind.TrueKeyword) return 'true'
  if (node.kind === ts.SyntaxKind.FalseKeyword) return 'false'
  if (node.kind === ts.SyntaxKind.UndefinedKeyword) return 'undefined'
  if (ts.isIdentifier(node) && node.text === 'undefined') return 'undefined'
  if (ts.isVoidExpression(node)) return 'undefined'
  return undefined
}

/** @param {ts.Expression} expr */
function needsTypeofParens(expr) {
  if (
    ts.isBinaryExpression(expr) ||
    ts.isConditionalExpression(expr) ||
    ts.isYieldExpression(expr) ||
    ts.isArrowFunction(expr) ||
    ts.isFunctionExpression(expr) ||
    ts.isObjectLiteralExpression(expr) ||
    ts.isArrayLiteralExpression(expr) ||
    ts.isTemplateExpression(expr) ||
    ts.isClassExpression(expr)
  ) {
    return true
  }
  if (ts.isAsExpression(expr) || ts.isSatisfiesExpression(expr)) return true
  return false
}

/** @param {ts.Expression} expr @param {ts.SourceFile} sf */
function parenExprText(expr, sf) {
  const t = expr.getText(sf)
  if (needsTypeofParens(expr)) return `(${t})`
  return t
}

/**
 * @param {ts.Type} t
 */
function isUnknownOrAny(t) {
  return (t.flags & ts.TypeFlags.Any) !== 0 || (t.flags & ts.TypeFlags.Unknown) !== 0
}

/** @param {ts.Expression} expr */
function isReadBooleanLikeCall(expr) {
  if (!ts.isCallExpression(expr) || !ts.isIdentifier(expr.expression)) return false
  const n = expr.expression.text
  return n === 'readBoolean' || n === 'readBooleanScalar'
}

/** @param {ts.Expression} expr @param {ts.SourceFile} sf */
function objectIsText(expr, lit, sf) {
  const inner = parenExprText(expr, sf)
  return `Object.is(${inner}, ${lit})`
}

/**
 * @param {ts.Type} t
 */
function classifyBooleanType(t) {
  const parts = unionParts(t)
  let hasUndefined = false
  let hasBoolean = false
  for (const p of parts) {
    if (p.flags & ts.TypeFlags.Undefined) {
      hasUndefined = true
      continue
    }
    if (p.flags & (ts.TypeFlags.Boolean | ts.TypeFlags.BooleanLiteral)) {
      hasBoolean = true
      continue
    }
    return 'other'
  }
  if (hasBoolean && hasUndefined) return 'booleanish'
  if (hasBoolean) return 'boolean-only'
  return 'other'
}

/** @param {ts.Expression} expr */
function needsUnaryNotParens(expr) {
  return (
    needsTypeofParens(expr) ||
    ts.isBinaryExpression(expr) ||
    ts.isPrefixUnaryExpression(expr) ||
    ts.isPostfixUnaryExpression(expr) ||
    ts.isAwaitExpression(expr)
  )
}

/** @param {ts.Expression} expr @param {ts.SourceFile} sf */
function bangText(expr, sf) {
  const t = expr.getText(sf)
  if (!needsUnaryNotParens(expr)) return `!${t}`
  return `!(${t})`
}

/** @param {ts.Expression} expr @param {ts.SourceFile} sf */
function doubleOptionalBangText(expr, sf) {
  const t = expr.getText(sf)
  if (!needsTypeofParens(expr)) return `!!${t}`
  return `!!(${t})`
}

/**
 * @param {ts.BinaryExpression} node
 * @param {ts.Expression} expr
 */
function isConditionContext(node, expr) {
  const p = node.parent
  if ((ts.isIfStatement(p) || ts.isWhileStatement(p) || ts.isDoStatement(p)) && p.expression === node)
    return true
  if (ts.isConditionalExpression(p) && p.condition === node) return true
  if (ts.isBinaryExpression(p)) {
    const op = p.operatorToken.kind
    if (
      (op === ts.SyntaxKind.AmpersandAmpersandToken || op === ts.SyntaxKind.BarBarToken) &&
      (p.left === node || p.right === node)
    ) {
      return true
    }
  }
  if (ts.isCaseClause(p) && p.expression === node) return true
  return false
}

/**
 * @param {ts.TypeChecker} checker
 * @param {ts.SourceFile} sf
 */
function collectReplacements(checker, sf) {
  /** @type {{ start: number, end: number, newText: string }[]} */
  const out = []

  function visit(node) {
    if (ts.isBinaryExpression(node)) {
      const op = node.operatorToken.kind

      if (
        (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken) &&
        ts.isTypeOfExpression(node.left) &&
        ts.isStringLiteral(node.right) &&
        node.right.text === 'undefined'
      ) {
        const expr = node.left.expression
        const eq = op === ts.SyntaxKind.EqualsEqualsEqualsToken
        const inner = parenExprText(expr, sf)
        const nullish = typeMayIncludeNull(checker, expr)
        const start = node.getStart(sf, false)
        const end = node.getEnd()
        if (nullish) {
          out.push({
            start,
            end,
            newText: eq ? `Object.is(${inner}, undefined)` : `!Object.is(${inner}, undefined)`,
          })
        } else {
          out.push({
            start,
            end,
            newText: eq ? `!isPresent(${inner})` : `isPresent(${inner})`,
          })
        }
        ts.forEachChild(node, visit)
        return
      }

      if (
        (op === ts.SyntaxKind.EqualsEqualsEqualsToken || op === ts.SyntaxKind.ExclamationEqualsEqualsToken) &&
        ts.isTypeOfExpression(node.right) &&
        ts.isStringLiteral(node.left) &&
        node.left.text === 'undefined'
      ) {
        const expr = node.right.expression
        const eq = op === ts.SyntaxKind.EqualsEqualsEqualsToken
        const inner = parenExprText(expr, sf)
        const nullish = typeMayIncludeNull(checker, expr)
        const start = node.getStart(sf, false)
        const end = node.getEnd()
        if (nullish) {
          out.push({
            start,
            end,
            newText: eq ? `Object.is(${inner}, undefined)` : `!Object.is(${inner}, undefined)`,
          })
        } else {
          out.push({
            start,
            end,
            newText: eq ? `!isPresent(${inner})` : `isPresent(${inner})`,
          })
        }
        ts.forEachChild(node, visit)
        return
      }

      if (op !== ts.SyntaxKind.EqualsEqualsEqualsToken && op !== ts.SyntaxKind.ExclamationEqualsEqualsToken) {
        ts.forEachChild(node, visit)
        return
      }

      const L = strictLiteralSide(node.left)
      const R = strictLiteralSide(node.right)
      if (L && R) {
        ts.forEachChild(node, visit)
        return
      }
      const lit = L ?? R
      const exprRaw = L ? node.right : R ? node.left : null
      if (!lit || !exprRaw || !ts.isExpression(exprRaw)) {
        ts.forEachChild(node, visit)
        return
      }
      const expr = exprRaw
      const eq = op === ts.SyntaxKind.EqualsEqualsEqualsToken
      const start = node.getStart(sf, false)
      const end = node.getEnd()

      if (lit === 'undefined') {
        const inner = parenExprText(expr, sf)
        const nullish = typeMayIncludeNull(checker, expr)
        if (nullish) {
          out.push({
            start,
            end,
            newText: eq ? `Object.is(${inner}, undefined)` : `!Object.is(${inner}, undefined)`,
          })
        } else {
          out.push({
            start,
            end,
            newText: eq ? `!isPresent(${inner})` : `isPresent(${inner})`,
          })
        }
        ts.forEachChild(node, visit)
        return
      }

      const cls = classifyBooleanType(checker.getTypeAtLocation(expr))
      const inCond = isConditionContext(node, expr)

      if (lit === 'true' && eq && (cls === 'boolean-only' || cls === 'booleanish')) {
        out.push({
          start,
          end,
          newText: inCond ? expr.getText(sf) : doubleOptionalBangText(expr, sf),
        })
        ts.forEachChild(node, visit)
        return
      }
      if (lit === 'true' && !eq && (cls === 'boolean-only' || cls === 'booleanish')) {
        out.push({ start, end, newText: bangText(expr, sf) })
        ts.forEachChild(node, visit)
        return
      }
      if (lit === 'false' && eq && cls === 'boolean-only') {
        out.push({ start, end, newText: bangText(expr, sf) })
        ts.forEachChild(node, visit)
        return
      }
      if (lit === 'false' && !eq && cls === 'boolean-only') {
        out.push({
          start,
          end,
          newText: inCond ? expr.getText(sf) : doubleOptionalBangText(expr, sf),
        })
        ts.forEachChild(node, visit)
        return
      }

      if (lit === 'false' && eq && cls === 'booleanish') {
        const inner = parenExprText(expr, sf)
        out.push({ start, end, newText: `Object.is(${inner}, false)` })
        ts.forEachChild(node, visit)
        return
      }

      // (x ?? true) 替代 x !== false（boolean | undefined，默认真）
      if (lit === 'false' && !eq && cls === 'booleanish') {
        const inner = parenExprText(expr, sf)
        out.push({ start, end, newText: `${inner} ?? true` })
        ts.forEachChild(node, visit)
        return
      }

      const exprType = checker.getTypeAtLocation(expr)
      if (lit === 'true' || lit === 'false') {
        if (isReadBooleanLikeCall(expr)) {
          const ttxt = lit === 'true' ? 'true' : 'false'
          if (lit === 'true' && eq) {
            out.push({ start, end, newText: doubleOptionalBangText(expr, sf) })
          } else if (lit === 'true' && !eq) {
            out.push({ start, end, newText: bangText(expr, sf) })
          } else if (lit === 'false' && eq) {
            out.push({ start, end, newText: objectIsText(expr, ttxt, sf) })
          } else if (lit === 'false' && !eq) {
            out.push({ start, end, newText: `!${objectIsText(expr, ttxt, sf)}` })
          }
          ts.forEachChild(node, visit)
          return
        }
        if (isUnknownOrAny(exprType)) {
          if (lit === 'true' && eq) {
            out.push({ start, end, newText: objectIsText(expr, 'true', sf) })
          } else if (lit === 'true' && !eq) {
            out.push({ start, end, newText: `!${objectIsText(expr, 'true', sf)}` })
          } else if (lit === 'false' && eq) {
            out.push({ start, end, newText: objectIsText(expr, 'false', sf) })
          } else if (lit === 'false' && !eq) {
            out.push({ start, end, newText: `!${objectIsText(expr, 'false', sf)}` })
          }
          ts.forEachChild(node, visit)
          return
        }
      }
    }

    ts.forEachChild(node, visit)
  }

  visit(sf)

  return dedupeReplacements(out)
}

/** @param {{ start: number, end: number, newText: string }[]} r */
function dedupeReplacements(r) {
  const byStart = new Map()
  for (const x of r) {
    byStart.set(x.start, x)
  }
  return [...byStart.values()].sort((a, b) => a.start - b.start)
}

function main() {
  const cfgPath = ts.findConfigFile(root, ts.sys.fileExists, 'tsconfig.json')
  const parsed = cfgPath
    ? ts.parseJsonConfigFileContent(
        ts.readConfigFile(cfgPath, ts.sys.readFile).config,
        ts.sys,
        path.dirname(cfgPath),
        { noEmit: true }
      )
    : { options: {} }

  const names = collectRootSources()
  const compilerOptions = {
    ...parsed.options,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true,
    jsx: ts.JsxEmit.ReactJSX,
  }

  const program = ts.createProgram(names, compilerOptions)
  const checker = program.getTypeChecker()

  let files = 0
  let repl = 0
  for (const abs of names) {
    const sf = program.getSourceFile(abs)
    if (!sf) continue
    const replacements = collectReplacements(checker, sf)
    if (!replacements.length) continue
    replacements.sort((a, b) => b.start - a.start)
    let text = fs.readFileSync(abs, 'utf8')
    for (const r of replacements) {
      text = text.slice(0, r.start) + r.newText + text.slice(r.end)
    }
    fs.writeFileSync(abs, text, 'utf8')
    files += 1
    repl += replacements.length
  }
  console.info(`simplify-literal-comparisons: ${repl} replacement(s) in ${files} file(s)`)
}

main()
