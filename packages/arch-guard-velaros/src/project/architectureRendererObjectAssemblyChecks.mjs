// VelarOS project architecture checks.
import { readFileSync } from 'node:fs'
import { relative } from 'node:path'

import ts from 'typescript'

import { isInsideDirectory, normalizePathSeparators } from './architectureFileUtils.mjs'
import { createArchitecturePaths } from './architecturePaths.mjs'

const LARGE_CONTEXT_MEMBER_LIMIT = 12
const LARGE_PROVIDER_OBJECT_LIMIT = 15
const LARGE_PAGE_MODEL_OBJECT_LIMIT = 15
const LARGE_CONSUMER_DESTRUCTURING_LIMIT = 11
const LARGE_TYPED_OBJECT_ASSEMBLY_LIMIT = 18
const LARGE_TYPED_OBJECT_MIN_DOMAIN_COUNT = 3
const LARGE_TYPED_OBJECT_MIN_CLASSIFIED_RATIO = 0.6
const ACTION_NAME_PATTERN =
  /^(set|handle|on|toggle|open|close|clear|run|validate|request|restore|resolve|stop|send|append|start|ensure|select|rename|delete|load|refresh|apply|update|replace|persist|save|confirm|approve|abort|finish|commit|dispatch|emit|interrupt)[A-Z_]/
// 声明文件、生成物、测试与夹具已由 arch-guard.config 的 files 作用域排除。
const OBJECT_ASSEMBLY_EXCLUDED_FILE_PATTERNS = [/\/i18n\/messages\//, /\/constants\//]
const OBJECT_ASSEMBLY_DOMAINS = [
  {
    name: 'identity',
    pattern:
      /(?:^id$|Id$|Ids$|^key$|^kind$|^type$|^name$|^title$|^session|^parent|^created|^updated|Timestamp$|At$)/,
  },
  {
    name: 'source',
    pattern:
      /(?:^source|Message|Messages|History|Transcript|Input|Request|Response|Original|Captured)/,
  },
  {
    name: 'configuration',
    pattern:
      /(?:Config|Options|Settings|Provider|Model|Mode|Profile|Policy|Feature|Permission|Locale|Strategy)/,
  },
  {
    name: 'usage',
    pattern:
      /(?:Token|Tokens|Usage|Budget|Estimate|Estimated|Percent|Count|Metrics|Cost|Stats|Passes|Turns)/,
  },
  {
    name: 'governance',
    pattern:
      /(?:Pipeline|Rollback|Invalidation|Protected|Dropped|Retained|Lifecycle|Evidence|Retrieval|Handle|Ledger|Anchor)/,
  },
  {
    name: 'runtime',
    pattern:
      /(?:State|Status|Phase|Stage|Task|Run|Execution|Command|Tool|Event|Action|Queue|Stream)/,
  },
  {
    name: 'presentation',
    pattern:
      /(?:View|Page|Panel|Layout|Section|Tab|Visible|Selected|Active|Open|Focused|Expanded|Collapsed)/,
  },
  {
    name: 'diagnostics',
    pattern:
      /(?:Debug|Trace|Error|Warning|Diagnostic|Log|Reason|ReasonCode|SourceGraph|Metadata|Meta)/,
  },
]

function skipWhitespaceAndComments(source, index) {
  let cursor = index

  while (cursor < source.length) {
    const char = source[cursor]
    const next = source[cursor + 1]

    if (/\s/.test(char)) {
      cursor += 1
      continue
    }

    if (char === '/' && next === '/') {
      const lineEnd = source.indexOf('\n', cursor + 2)
      cursor = lineEnd === -1 ? source.length : lineEnd + 1
      continue
    }

    if (char === '/' && next === '*') {
      const blockEnd = source.indexOf('*/', cursor + 2)
      cursor = blockEnd === -1 ? source.length : blockEnd + 2
      continue
    }

    break
  }

  return cursor
}

function findMatchingBrace(source, openIndex) {
  let depth = 0
  let quote = null
  let escaped = false

  for (let index = openIndex; index < source.length; index += 1) {
    const char = source[index]
    const next = source[index + 1]

    if (quote) {
      if (escaped) {
        escaped = false
        continue
      }

      if (char === '\\') {
        escaped = true
        continue
      }

      if (char === quote) {
        quote = null
      }

      continue
    }

    if (char === '/' && next === '/') {
      const lineEnd = source.indexOf('\n', index + 2)
      index = lineEnd === -1 ? source.length : lineEnd
      continue
    }

    if (char === '/' && next === '*') {
      const blockEnd = source.indexOf('*/', index + 2)
      index = blockEnd === -1 ? source.length : blockEnd + 1
      continue
    }

    if (char === '"' || char === "'" || char === '`') {
      quote = char
      continue
    }

    if (char === '{') {
      depth += 1
      continue
    }

    if (char === '}') {
      depth -= 1
      if (depth === 0) return index
    }
  }

  return -1
}

function readIdentifier(source, index) {
  const match = /^[A-Za-z_$][\w$]*/.exec(source.slice(index))
  return match ? match[0] : null
}

function skipTopLevelValue(source, index) {
  let cursor = index
  let curlyDepth = 0
  let bracketDepth = 0
  let parenDepth = 0
  let quote = null
  let escaped = false

  while (cursor < source.length) {
    const char = source[cursor]
    const next = source[cursor + 1]

    if (quote) {
      if (escaped) {
        escaped = false
        cursor += 1
        continue
      }

      if (char === '\\') {
        escaped = true
        cursor += 1
        continue
      }

      if (char === quote) {
        quote = null
      }

      cursor += 1
      continue
    }

    if (char === '/' && next === '/') {
      const lineEnd = source.indexOf('\n', cursor + 2)
      cursor = lineEnd === -1 ? source.length : lineEnd + 1
      continue
    }

    if (char === '/' && next === '*') {
      const blockEnd = source.indexOf('*/', cursor + 2)
      cursor = blockEnd === -1 ? source.length : blockEnd + 2
      continue
    }

    if (char === '"' || char === "'" || char === '`') {
      quote = char
      cursor += 1
      continue
    }

    if (char === '{') curlyDepth += 1
    if (char === '}') {
      if (curlyDepth === 0 && bracketDepth === 0 && parenDepth === 0) return cursor
      curlyDepth -= 1
    }
    if (char === '[') bracketDepth += 1
    if (char === ']') bracketDepth -= 1
    if (char === '(') parenDepth += 1
    if (char === ')') parenDepth -= 1

    if (char === ',' && curlyDepth === 0 && bracketDepth === 0 && parenDepth === 0)
      return cursor + 1

    cursor += 1
  }

  return cursor
}

function collectTopLevelObjectPropertyNames(objectBody) {
  const propertyNames = []
  let cursor = 0

  while (cursor < objectBody.length) {
    cursor = skipWhitespaceAndComments(objectBody, cursor)

    if (objectBody.startsWith('...', cursor)) {
      cursor = skipTopLevelValue(objectBody, cursor + 3)
      continue
    }

    const name = readIdentifier(objectBody, cursor)
    if (!name) {
      cursor += 1
      continue
    }

    cursor += name.length
    cursor = skipWhitespaceAndComments(objectBody, cursor)

    const delimiter = objectBody[cursor]
    if (delimiter === ':' || delimiter === ',' || delimiter === undefined) {
      propertyNames.push(name)
      cursor = delimiter === ':' ? skipTopLevelValue(objectBody, cursor + 1) : cursor + 1
      continue
    }

    if (delimiter === '(') {
      propertyNames.push(name)
      cursor = skipTopLevelValue(objectBody, cursor)
      continue
    }

    cursor += 1
  }

  return propertyNames
}

function collectInterfaceMemberNames(interfaceBody) {
  return [...interfaceBody.matchAll(/^\s{2}([A-Za-z_$][\w$]*)\??\s*[:(<]/gm)].map(
    (match) => match[1]
  )
}

function hasMixedStateAndActions(names) {
  const actionCount = names.filter((name) => ACTION_NAME_PATTERN.test(name)).length
  return actionCount > 0 && actionCount < names.length
}

function isObjectAssemblyExcludedFile(file, paths) {
  const relativeFile = normalizePathSeparators(relative(paths.ROOT_DIR, file))
  return OBJECT_ASSEMBLY_EXCLUDED_FILE_PATTERNS.some((pattern) => pattern.test(relativeFile))
}

function getTsPropertyNameText(name) {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name) || ts.isNumericLiteral(name))
    return name.text

  return null
}

function collectTsObjectPropertyNames(objectLiteral) {
  const names = []

  for (const property of objectLiteral.properties) {
    if (ts.isSpreadAssignment(property)) {
      continue
    }

    if (
      ts.isPropertyAssignment(property) ||
      ts.isShorthandPropertyAssignment(property) ||
      ts.isMethodDeclaration(property) ||
      ts.isGetAccessorDeclaration(property) ||
      ts.isSetAccessorDeclaration(property)
    ) {
      const name = getTsPropertyNameText(property.name)
      if (name) {
        names.push(name)
      }
    }
  }

  return names
}

function classifyObjectAssemblyDomains(names) {
  const domains = new Set()
  let classifiedCount = 0

  for (const name of names) {
    const domain = OBJECT_ASSEMBLY_DOMAINS.find((candidate) => candidate.pattern.test(name))
    if (!domain) {
      continue
    }

    domains.add(domain.name)
    classifiedCount += 1
  }

  return {
    classifiedCount,
    domains: [...domains],
  }
}

function describeObjectAssemblyContainer(sourceFile, objectLiteral) {
  const parent = objectLiteral.parent

  if (ts.isVariableDeclaration(parent) && ts.isIdentifier(parent.name))
    return `object "${parent.name.text}"`

  if (ts.isPropertyAssignment(parent)) {
    const propertyName = getTsPropertyNameText(parent.name)
    if (propertyName) return `property "${propertyName}"`
  }

  if (ts.isReturnStatement(parent)) return 'returned object'

  return 'object literal'
}

function findObjectLiteralBody(source, declarationName) {
  const pattern = new RegExp(`\\bconst\\s+${declarationName}\\s*(?::[^=]+)?=\\s*\\{`, 'm')
  const match = pattern.exec(source)
  if (!match) return null

  const openIndex = match.index + match[0].lastIndexOf('{')
  const closeIndex = findMatchingBrace(source, openIndex)
  if (closeIndex === -1) return null

  return source.slice(openIndex + 1, closeIndex)
}

function lineNumberForIndex(source, index) {
  return source.slice(0, index).split(/\r?\n/).length
}

function checkContextValueInterfaces(file, source, section) {
  for (const match of source.matchAll(/interface\s+(\w*ContextValue)\s*[^{]*\{([\s\S]*?)\n\}/g)) {
    const [, interfaceName, body] = match
    const members = collectInterfaceMemberNames(body)

    if (members.length <= LARGE_CONTEXT_MEMBER_LIMIT || !hasMixedStateAndActions(members)) {
      continue
    }

    section.add(
      `${file}:${lineNumberForIndex(source, match.index)} ${interfaceName} exposes ${members.length} flat state/action fields. Group context values by renderer domain before exposing them.`
    )
  }
}

function checkProviderValues(file, source, section) {
  for (const match of source.matchAll(/<[\w.]+\.Provider\s+value=\{([A-Za-z_$][\w$]*)\}/g)) {
    const valueName = match[1]
    const objectBody = findObjectLiteralBody(source, valueName)
    if (!objectBody) {
      continue
    }

    const propertyNames = collectTopLevelObjectPropertyNames(objectBody)
    if (
      propertyNames.length <= LARGE_PROVIDER_OBJECT_LIMIT ||
      !hasMixedStateAndActions(propertyNames)
    ) {
      continue
    }

    section.add(
      `${file}:${lineNumberForIndex(source, match.index)} Provider value "${valueName}" exposes ${propertyNames.length} flat state/action fields. Split it into domain slices before passing it through Context.`
    )
  }
}

function checkPageModelSnapshots(file, source, section) {
  const normalizedFile = normalizePathSeparators(file)
  if (!/\/use[A-Z]\w*PageModel\.tsx?$/.test(normalizedFile)) return

  const objectBody = findObjectLiteralBody(source, 'snapshot')
  if (!objectBody) return

  const propertyNames = collectTopLevelObjectPropertyNames(objectBody)
  if (propertyNames.length <= LARGE_PAGE_MODEL_OBJECT_LIMIT) return

  section.add(
    `${file}: page model snapshot exposes ${propertyNames.length} flat fields. Group page model output by presentation domain.`
  )
}

function collectObjectBindingNames(bindingPattern) {
  const names = []

  function visitBindingName(name) {
    if (ts.isIdentifier(name)) {
      names.push(name.text)
      return
    }

    if (ts.isObjectBindingPattern(name)) {
      for (const element of name.elements) {
        visitBindingName(element.name)
      }
      return
    }

    if (ts.isArrayBindingPattern(name)) {
      for (const element of name.elements) {
        if (!ts.isOmittedExpression(element)) {
          visitBindingName(element.name)
        }
      }
    }
  }

  visitBindingName(bindingPattern)
  return names
}

function getSourceFileKind(file) {
  return file.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
}

/** Zod 对象的参数声明校验形状，不是把业务数据装配成一条总线。 */
function collectZodObjectFactories(sourceFile) {
  const methods = ['object', 'strictObject', 'looseObject']
  const factories = new Set()
  for (const statement of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== 'zod' ||
      statement.importClause?.isTypeOnly
    )
      continue
    const defaultName = statement.importClause?.name
    if (defaultName) for (const method of methods) factories.add(`${defaultName.text}.${method}`)
    const bindings = statement.importClause?.namedBindings
    if (!bindings) continue
    if (ts.isNamespaceImport(bindings)) {
      for (const method of methods) factories.add(`${bindings.name.text}.${method}`)
      continue
    }
    for (const element of bindings.elements) {
      if (element.isTypeOnly) continue
      const imported = (element.propertyName ?? element.name).text
      if (imported === 'z') {
        for (const method of methods) factories.add(`${element.name.text}.${method}`)
      } else if (methods.includes(imported)) factories.add(element.name.text)
    }
  }
  return factories
}

function isZodObjectShape(node, factories) {
  const call = node.parent
  if (!ts.isCallExpression(call) || call.arguments[0] !== node) return false
  const callee = call.expression
  if (ts.isIdentifier(callee)) return factories.has(callee.text)
  return (
    ts.isPropertyAccessExpression(callee) &&
    ts.isIdentifier(callee.expression) &&
    factories.has(`${callee.expression.text}.${callee.name.text}`)
  )
}

function checkLargeTypedObjectAssembly(file, source, section, paths) {
  if (isObjectAssemblyExcludedFile(file, paths)) return

  const sourceFile = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    getSourceFileKind(file)
  )
  const zodObjectFactories = collectZodObjectFactories(sourceFile)

  function visit(node) {
    if (ts.isObjectLiteralExpression(node)) {
      const hasSpread = node.properties.some((property) => ts.isSpreadAssignment(property))
      const isArrayItem = ts.isArrayLiteralExpression(node.parent)

      if (!hasSpread && !isArrayItem && !isZodObjectShape(node, zodObjectFactories)) {
        const propertyNames = collectTsObjectPropertyNames(node)
        const classification = classifyObjectAssemblyDomains(propertyNames)
        const classifiedRatio =
          propertyNames.length > 0 ? classification.classifiedCount / propertyNames.length : 0

        if (
          propertyNames.length > LARGE_TYPED_OBJECT_ASSEMBLY_LIMIT &&
          classification.domains.length >= LARGE_TYPED_OBJECT_MIN_DOMAIN_COUNT &&
          classifiedRatio >= LARGE_TYPED_OBJECT_MIN_CLASSIFIED_RATIO
        ) {
          const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1
          section.add(
            `${file}:${line} ${describeObjectAssemblyContainer(
              sourceFile,
              node
            )} exposes ${propertyNames.length} flat fields across ${classification.domains.join(
              ', '
            )}. Split heavyweight objects into named category slices before final assembly.`
          )
        }
      }
    }

    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
}

function checkLargeConsumerDestructuring(file, source, section) {
  const sourceFile = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    getSourceFileKind(file)
  )

  function visit(node) {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isObjectBindingPattern(node.name) &&
      node.initializer
    ) {
      const names = collectObjectBindingNames(node.name)

      if (names.length > LARGE_CONSUMER_DESTRUCTURING_LIMIT && hasMixedStateAndActions(names)) {
        const initializerText = node.initializer.getText(sourceFile).replace(/\s+/g, ' ').trim()
        const line =
          sourceFile.getLineAndCharacterOfPosition(node.name.getStart(sourceFile)).line + 1
        section.add(
          `${file}:${line} destructures ${names.length} mixed state/action fields from "${initializerText}". Keep renderer model consumers grouped by domain instead of flattening them into local variables.`
        )
      }
    }

    ts.forEachChild(node, visit)
  }

  visit(sourceFile)
}

function checkRendererObjectAssembly(context, report) {
  const paths = createArchitecturePaths(context.rootDir)
  const section = report.section('Renderer object assembly')
  const typedObjectSection = report.section('Typed object assembly')
  const sourceFiles = context.allTypeScriptFiles
  const rendererFiles = sourceFiles.filter((file) =>
    isInsideDirectory(file, paths.RENDERER_ALIAS_DIR)
  )

  for (const file of sourceFiles) {
    const source = readFileSync(file, 'utf-8')
    checkLargeTypedObjectAssembly(file, source, typedObjectSection, paths)
  }

  for (const file of rendererFiles) {
    const source = readFileSync(file, 'utf-8')

    checkContextValueInterfaces(file, source, section)
    checkProviderValues(file, source, section)
    checkPageModelSnapshots(file, source, section)
    checkLargeConsumerDestructuring(file, source, section)
  }
}

export { checkRendererObjectAssembly }
