// 用途：检查主进程新根的抽象层归属、IPC 注册入口与跨层依赖。
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const PLATFORM = 'src/main/platform/'
const LAYERS = new Set([
  'bootstrap',
  'application',
  'domain',
  'adapters',
  'infrastructure',
  'utils',
])
const ADAPTERS = new Set(['ipc', 'hooks', 'windows'])
const INFRASTRUCTURE = new Set(['native', 'network', 'process', 'resources', 'storage'])
const BOOTSTRAP = new Set(['assembly', 'runtime'])
const APPLICATION = new Set(['runtime', 'state', 'services'])
const DOMAIN = new Set(['types', 'rules'])
const DOMAIN_PROTOCOL_INPUTS = new Set([
  `${PLATFORM}adapters/ipc/types.ts`,
  `${PLATFORM}adapters/ipc/schemaPrimitives.ts`,
])
const RETIRED_PATHS = new Set([
  'src/main/agent/AgentRoleEngine.ts',
  'src/main/agent/DesktopAgentRoles.ts',
  'src/main/legacy/execution/Runtime.ts',
])
const RETIRED_PREFIXES = [
  'src/main/bootstrap/',
  'src/main/chat/',
  'src/main/knowledge/',
  'src/main/legacy/knowledge/',
  'src/main/legacy/ledger/',
  'src/main/agent/custom-agents/',
  'src/main/agent/sub-agents/',
]

function layerOf(path) {
  if (!path?.startsWith(PLATFORM)) return null
  return path.slice(PLATFORM.length).split('/')[0]
}

function resolveSource(from, specifier, sources) {
  let base
  if (specifier.startsWith('.')) base = relative(ROOT, resolve(ROOT, dirname(from), specifier))
  else if (specifier.startsWith('@main/platform/'))
    base = `${PLATFORM}${specifier.slice('@main/platform/'.length)}`
  else return null
  base = base
    .split(sep)
    .join('/')
    .replace(/\?modulePath$/u, '')
  const stem = base.replace(/\.(?:js|ts)$/u, '')
  return (
    [base, `${stem}.ts`, `${stem}.tsx`, `${stem}/index.ts`].find((path) => sources.has(path)) ??
    null
  )
}

function dependencies(path, source, sources) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true)
  const edges = []
  for (const node of file.statements) {
    if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) continue
    if (!node.moduleSpecifier || !ts.isStringLiteral(node.moduleSpecifier)) continue
    const specifier = node.moduleSpecifier.text
    let typeOnly = Boolean(
      node.isTypeOnly || (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly)
    )
    if (!typeOnly && ts.isImportDeclaration(node)) {
      const bindings = node.importClause?.namedBindings
      typeOnly = Boolean(
        !node.importClause?.name &&
        bindings &&
        ts.isNamedImports(bindings) &&
        bindings.elements.length &&
        bindings.elements.every((element) => element.isTypeOnly)
      )
    }
    if (!typeOnly && ts.isExportDeclaration(node)) {
      const clause = node.exportClause
      typeOnly = Boolean(
        clause &&
        ts.isNamedExports(clause) &&
        clause.elements.length &&
        clause.elements.every((element) => element.isTypeOnly)
      )
    }
    edges.push({ target: resolveSource(path, specifier, sources), typeOnly })
  }
  return edges
}

/** 只检查文件实际所属的抽象层；类型端口可以跨层引用，实现不能反向装配。 */
export function findMainRuntimeBoundaryViolations(sources) {
  const errors = []
  for (const [path, source] of sources) {
    if (RETIRED_PATHS.has(path) || RETIRED_PREFIXES.some((prefix) => path.startsWith(prefix)))
      errors.push(`${path}: 已退出主进程的能力不能重新进入主线`)
    if (!path.startsWith(PLATFORM)) continue
    if (path === `${PLATFORM}index.ts`) continue
    const parts = path.slice(PLATFORM.length).split('/')
    const layer = parts[0]
    if (!LAYERS.has(layer)) {
      errors.push(`${path}: 主进程源码必须归入抽象层或 utils`)
      continue
    }
    if (parts.includes('impl')) errors.push(`${path}: 实现文件直接放入所属层`)
    if (layer === 'application' && (parts.length !== 3 || !APPLICATION.has(parts[1])))
      errors.push(`${path}: application 必须归入 runtime、state 或 services`)
    if (layer === 'domain' && (parts.length !== 3 || !DOMAIN.has(parts[1])))
      errors.push(`${path}: domain 必须归入 types 或 rules`)
    if (layer === 'utils' && parts.length !== 2) errors.push(`${path}: utils 文件直接平铺`)
    if (layer === 'utils') {
      const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true)
      if (file.statements.some((node) => ts.isClassDeclaration(node) || ts.isClassExpression(node)))
        errors.push(`${path}: utils 只放无状态纯函数`)
    }
    if (
      layer === 'bootstrap' &&
      !(parts.length === 2 && parts[1] === 'ipc.ts') &&
      !(parts.length === 3 && BOOTSTRAP.has(parts[1]))
    )
      errors.push(`${path}: bootstrap 只保留统一 IPC 入口及 assembly、runtime`)
    if (layer === 'adapters' && (parts.length !== 3 || !ADAPTERS.has(parts[1])))
      errors.push(`${path}: adapter 必须归入 ipc、hooks 或 windows`)
    if (layer === 'infrastructure' && (parts.length !== 3 || !INFRASTRUCTURE.has(parts[1])))
      errors.push(`${path}: infrastructure 必须归入已登记的设施目录`)
    if (
      layer !== 'adapters' &&
      path !== `${PLATFORM}bootstrap/ipc.ts` &&
      /(?:^|\/)ipc\.ts$/iu.test(path)
    )
      errors.push(`${path}: IPC 处理器集中在 adapters/ipc`)
    for (const { target, typeOnly } of dependencies(path, source, sources)) {
      const targetLayer = layerOf(target)
      if (!targetLayer) continue
      if (layer === 'utils' && ['bootstrap', 'application', 'adapters'].includes(targetLayer))
        errors.push(`${path}: utils 不能依赖上层 ${target}`)
      if (layer === 'utils' && targetLayer === 'infrastructure' && !typeOnly)
        errors.push(`${path}: utils 不能加载设施实现 ${target}`)
      if (
        layer === 'domain' &&
        ['bootstrap', 'application', 'adapters'].includes(targetLayer) &&
        !DOMAIN_PROTOCOL_INPUTS.has(target)
      )
        errors.push(`${path}: domain 不能依赖上层 ${target}`)
      if (layer === 'domain' && targetLayer === 'infrastructure' && !typeOnly)
        errors.push(`${path}: domain 不能加载设施实现 ${target}`)
      if (
        layer === 'infrastructure' &&
        ['bootstrap', 'application', 'adapters'].includes(targetLayer)
      )
        errors.push(`${path}: infrastructure 不能依赖上层 ${target}`)
      if (layer === 'application' && ['bootstrap', 'adapters'].includes(targetLayer))
        errors.push(`${path}: application 不能依赖组装或入口 ${target}`)
      if (layer === 'adapters' && targetLayer === 'bootstrap')
        errors.push(`${path}: adapter 不能反向依赖组装根 ${target}`)
    }
  }
  const registration = sources.get(`${PLATFORM}bootstrap/ipc.ts`)
  if (
    registration &&
    (!registration.includes('createIpcRegistry') || !registration.includes('adapters: ['))
  )
    errors.push(`${PLATFORM}bootstrap/ipc.ts: IPC 必须在单一入口统一注册`)
  return errors
}

function sourceFiles(directory, sources = new Map()) {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = resolve(directory, entry.name)
    if (entry.isDirectory()) sourceFiles(file, sources)
    else if (/\.(?:ts|tsx|mjs|cjs|js)$/u.test(entry.name))
      sources.set(relative(ROOT, file).split(sep).join('/'), readFileSync(file, 'utf8'))
  }
  return sources
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const errors = findMainRuntimeBoundaryViolations(sourceFiles(resolve(ROOT, 'src')))
  if (errors.length) {
    console.error(errors.join('\n'))
    process.exitCode = 1
  } else console.info('main runtime boundary: 抽象层、IPC 入口与依赖方向检查通过')
}
