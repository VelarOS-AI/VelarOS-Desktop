#!/usr/bin/env node
// 用途：CSS Module 的名字要对得上——样式里定义的类要有组件用到，组件引用的类、样式引用的动画要有定义（零容忍）。
//
// CSS Module 的类名会被打散成哈希，组件不引用就不可能套到任何元素上：没人引用的规则是纯粹的死样式，
// 而且不报任何错，界面改版之后一留就是几百行。反过来，组件引用了样式里没有的类，拿到的是 undefined，
// 同样不报错——拼进模板字符串还会在元素上留下一个字面的 `undefined` 类。
//
// 判据：
//  ① 死类：`*.module.css` 选择器里的本地类名（`:global(...)` 里的、`@keyframes` 的不算），在渲染进程任何
//     源码里都没有以整词出现（原名或 camelCase），也不被 `composes` 引用，也不以导入方里某个模板前缀
//     （`tone${...}` 这类拼接）开头，即判死。按「提到过就算用」算，宁可漏判不误伤；
//  ② 悬空引用：`styles.x`、`styles['x']`，以及 `const cx = StyleUtils.bindCx(styles)` 之后 `cx('x')` 的
//     字符串实参，对应的样式文件里没有这个类，即报错；
//  ③ 悬空动画：模块里 `animation` 用到的动画名也会被打散，够不着全局样式或别的文件里的同名 `@keyframes`，
//     动画静悄悄地不播。所以模块里引用的动画名必须在本文件有 `@keyframes`（确实要用全局动画就写
//     `:global(名字)`）。
//
// 红了：死类删掉规则（逗号列表里只删死的那一支），悬空引用删掉引用或补上样式，悬空动画把 @keyframes 定义到本文件。
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const RendererRoot = 'src/renderer/src'

function listFiles() {
  return (
    execFileSync(
      'git',
      ['ls-files', '-z', '--cached', '--others', '--exclude-standard', RendererRoot],
      { cwd: ROOT_DIR, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
    )
      .split('\0')
      // 未暂存的删除仍在 Git 索引里；检查当前工作区，与其它源码门禁保持一致。
      .filter((path) => path && existsSync(resolve(ROOT_DIR, path)))
  )
}

function resolveStylesheet(specifier, importer) {
  return specifier.startsWith('@/')
    ? resolve(ROOT_DIR, RendererRoot, specifier.slice(2))
    : resolve(ROOT_DIR, dirname(importer), specifier)
}

/** 样式文件里的本地类名与被 composes 引用的类名。只看选择器位置：`{` 之前、上一个 `;` `{` `}` 之后。 */
function readStylesheet(path) {
  const text = readFileSync(path, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//gu, ' ')
    .replace(/(["'])(?:\\.|(?!\1).)*\1/gu, ' ')
  const classes = new Set()
  let insideKeyframes = 0
  let depth = 0
  for (const match of text.matchAll(/([^{};]*)([{}])/gu)) {
    const [, prelude, brace] = match
    if (brace === '}') {
      depth -= 1
      if (insideKeyframes > depth) insideKeyframes = 0
      continue
    }
    depth += 1
    const selector = prelude.trim()
    if (selector.startsWith('@')) {
      if (/^@(?:-\w+-)?keyframes\b/u.test(selector)) insideKeyframes = depth
      continue
    }
    if (insideKeyframes) continue
    const local = selector.replace(/:global\((?:[^()]|\([^()]*\))*\)/gu, ' ')
    for (const name of local.matchAll(/\.(-?[_a-zA-Z][\w-]*)/gu)) classes.add(name[1])
  }
  const composed = new Set(
    [...text.matchAll(/composes:\s*([\w\s-]+?)(?:\s+from\b[^;]*)?;/gu)].flatMap((match) =>
      match[1].trim().split(/\s+/u)
    )
  )
  const keyframes = new Set(
    [...text.matchAll(/@(?:-\w+-)?keyframes\s+([\w-]+)/gu)].map((match) => match[1])
  )
  const animations = new Set()
  for (const declaration of text.matchAll(/(?:^|[;{\s])animation(?:-name)?\s*:\s*([^;}]+)/gu)) {
    const value = declaration[1]
      .replace(/:global\([^()]*\)/gu, ' ')
      .replace(/[\w-]+\((?:[^()]|\([^()]*\))*\)/gu, ' ')
    for (const token of value.split(/[\s,]+/u)) {
      if (/^[a-zA-Z_][\w-]*$/u.test(token) && !AnimationKeywords.has(token)) animations.add(token)
    }
  }
  return { classes, composed, keyframes, animations }
}

/** `animation` 简写里不是动画名的关键字。 */
const AnimationKeywords = new Set([
  'none',
  'infinite',
  'normal',
  'reverse',
  'alternate',
  'alternate-reverse',
  'forwards',
  'backwards',
  'both',
  'running',
  'paused',
  'linear',
  'ease',
  'ease-in',
  'ease-out',
  'ease-in-out',
  'step-start',
  'step-end',
  'initial',
  'inherit',
  'unset',
  'revert',
])

function toCamelCase(name) {
  return name.replace(/-([a-z0-9])/gu, (_, letter) => letter.toUpperCase())
}

function toKebabCase(name) {
  return name.replace(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`)
}

const files = listFiles()
const stylesheets = new Map(
  files
    .filter((path) => path.endsWith('.module.css'))
    .map((path) => [resolve(ROOT_DIR, path), { path, ...readStylesheet(resolve(ROOT_DIR, path)) }])
)
const sources = files
  .filter((path) => /\.(?:ts|tsx)$/u.test(path))
  .map((path) => ({ path, text: readFileSync(resolve(ROOT_DIR, path), 'utf8') }))

/** 每份样式文件的导入方里出现过的模板前缀，例如 `tone${tone}` 的 `tone`。 */
const templatePrefixes = new Map()
/** 组件对样式类的引用：[样式文件绝对路径, 类名, 源文件, 行号]。 */
const references = []

for (const { path, text } of sources) {
  if (!text.includes('.module.css')) continue
  const source = ts.createSourceFile(
    path,
    text,
    ts.ScriptTarget.Latest,
    true,
    path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  )
  const bindings = new Map()
  for (const statement of source.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.moduleSpecifier.text.endsWith('.module.css')
    ) {
      const target = resolveStylesheet(statement.moduleSpecifier.text, path)
      if (statement.importClause?.name) bindings.set(statement.importClause.name.text, target)
      const prefixes = templatePrefixes.get(target) ?? []
      for (const match of text.matchAll(/[`'"]([a-zA-Z][\w-]*)\$\{/gu)) prefixes.push(match[1])
      templatePrefixes.set(target, prefixes)
    }
  }
  if (bindings.size === 0) continue

  const classNameBinders = new Map()
  const record = (target, name, node) => {
    const { line } = source.getLineAndCharacterOfPosition(node.getStart(source))
    references.push([target, name, path, line + 1])
  }
  const collectArgument = (target, argument) => {
    if (ts.isStringLiteralLike(argument)) {
      for (const name of argument.text.split(/\s+/u).filter(Boolean)) record(target, name, argument)
    } else if (ts.isConditionalExpression(argument)) {
      collectArgument(target, argument.whenTrue)
      collectArgument(target, argument.whenFalse)
    } else if (
      ts.isBinaryExpression(argument) &&
      argument.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    ) {
      collectArgument(target, argument.right)
    } else if (ts.isObjectLiteralExpression(argument)) {
      for (const property of argument.properties) {
        if (
          property.name &&
          (ts.isIdentifier(property.name) || ts.isStringLiteralLike(property.name))
        )
          record(target, property.name.text, property)
      }
    }
  }
  const visit = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.initializer &&
      ts.isCallExpression(node.initializer) &&
      /bindCx$/u.test(node.initializer.expression.getText(source))
    ) {
      const [argument] = node.initializer.arguments
      if (argument && ts.isIdentifier(argument) && bindings.has(argument.text))
        classNameBinders.set(node.name.text, bindings.get(argument.text))
    }
    if (
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      bindings.has(node.expression.text)
    )
      record(bindings.get(node.expression.text), node.name.text, node)
    if (
      ts.isElementAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      bindings.has(node.expression.text) &&
      ts.isStringLiteralLike(node.argumentExpression)
    )
      record(bindings.get(node.expression.text), node.argumentExpression.text, node)
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      classNameBinders.has(node.expression.text)
    ) {
      const target = classNameBinders.get(node.expression.text)
      for (const argument of node.arguments) collectArgument(target, argument)
    }
    ts.forEachChild(node, visit)
  }
  visit(source)
}

const failures = []

for (const [target, { path, classes, composed }] of stylesheets) {
  const prefixes = templatePrefixes.get(target) ?? []
  const dead = []
  for (const name of classes) {
    if (composed.has(name)) continue
    if (prefixes.some((prefix) => name.startsWith(prefix))) continue
    const word = new RegExp(`(^|[^\\w-])(${name}|${toCamelCase(name)})($|[^\\w-])`, 'u')
    if (sources.some(({ text }) => word.test(text))) continue
    dead.push(name)
  }
  if (dead.length > 0) failures.push(`${path}：没有组件用到的类 ${dead.join('、')}`)
}

for (const { path, keyframes, animations } of stylesheets.values()) {
  const dangling = [...animations].filter((name) => !keyframes.has(name))
  if (dangling.length > 0)
    failures.push(`${path}：animation 引用了本文件没有定义的动画 ${dangling.join('、')}`)
}

for (const [target, name, path, line] of references) {
  const stylesheet = stylesheets.get(target)
  if (!stylesheet) continue
  if (stylesheet.classes.has(name) || stylesheet.classes.has(toKebabCase(name))) continue
  failures.push(`${path}:${line}：引用了 ${stylesheet.path} 里没有的类 ${name}`)
}

if (failures.length > 0) {
  console.error(
    'cssModuleClasses 探针失败：CSS Module 的名字对不上。死类删掉规则，悬空引用删掉引用或补上样式，悬空动画把 @keyframes 定义到本文件。'
  )
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}

const classCount = [...stylesheets.values()].reduce((sum, sheet) => sum + sheet.classes.size, 0)
console.log(
  `OK: cssModuleClasses 通过——${stylesheets.size} 份 CSS Module 的 ${classCount} 个类都有组件用到，` +
    `${references.length} 处引用都有定义。`
)
