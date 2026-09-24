#!/usr/bin/env node
// 用途：守 IPC 安全边界——每条 renderer request 通道都必须被显式风险分级，高危通道必须有参数 schema。
//
// 为什么必须开：21 条自研门禁没有一条守安全边界，而 IPC 是全应用的安全总闸（含
// `System_StartConsoleCommand` 这类任意命令执行）。高危名单是一张**手维护的闭集**：新增一条会改状态的
// 通道时，「记得把它加进高危名单」是一条纯人肉规约——漏登记 = 少一道 zod 参数校验，而且**零信号**。
// 安全边界的特征是「从不漂移，直到一次致命漂移」，按痛点建门禁的机制对它天然失明，只能靠机械门。
//
// 四条判据：
//  ① 分级完整性：`IpcRequestContracts` 里每条通道，要么在 `HighRiskRendererIpcChannels` 里，
//     要么在本目录的低危登记表 `ipcRiskClassification.lowrisk.json` 里带理由登记。新增通道两边
//     都不在即红（棘轮：低危表只准缩小，存量条目已冻结）。
//  ② fail-closed schema：高危通道必须在各 IPC 所有者的请求 schema 表里
//     有 zod schema。运行期已经 fail-closed（缺 schema 抛 VALIDATION），这条门把它提前到提交期。
//     主进程一侧已断开的通道（`ipcDisconnectedChannels.json`）没有处理者，调用到不了校验，暂免；
//     重新接上处理者时 check:architecture 会要求把它移出名单，schema 要求随之恢复。
//  ③ 名单本身不许烂：高危名单与低危表里的通道必须都是真实存在的 request 通道
//     （拼错 / 改名 / 只在事件面存在的通道会让「已登记」变成幻觉）。
//  ④ 来源信任豁免必须带理由：`SenderTrustExemptRendererIpcChannels` 的每条 value 非空。
//
// 清理完低危存量或删掉通道后跑 `bun run scripts:run check:ipc-risk:update` 收紧登记表。
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

const SCRIPT_DIR = resolve(fileURLToPath(import.meta.url), '..')
const ROOT_DIR = resolve(SCRIPT_DIR, '../..')
const CONTRACTS_PATH = resolve(ROOT_DIR, 'packages/ipc/src/contracts.ts')
const CHANNELS_PATH = resolve(ROOT_DIR, 'packages/ipc/src/channels.ts')
const SENDER_SECURITY_PATH = resolve(ROOT_DIR, 'src/main/platform/adapters/ipc/senderPolicy.ts')
const REQUEST_VALIDATION_PATH = resolve(ROOT_DIR, 'src/main/platform/adapters/ipc/requestSchemas.ts')
const LOW_RISK_REGISTRY_PATH = resolve(SCRIPT_DIR, 'ipcRiskClassification.lowrisk.json')
const DISCONNECTED_CHANNELS_PATH = resolve(SCRIPT_DIR, 'ipcDisconnectedChannels.json')
const HighRiskSetName = 'HighRiskRendererIpcChannels'
const SenderTrustExemptMapName = 'SenderTrustExemptRendererIpcChannels'
const SchemaRegistryName = 'IpcRequestArgSchemas'
const RequestContractsTypeName = 'IpcRequestContracts'
const shouldUpdateRegistry = process.argv.slice(2).includes('--update')

function toPosix(filePath) {
  return relative(ROOT_DIR, filePath).split(sep).join('/')
}

function parseFile(filePath) {
  return ts.createSourceFile(
    filePath,
    readFileSync(filePath, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS
  )
}

/** `[IpcChannel.Foo]` 形态的计算属性名 → `Foo`。 */
function readChannelMemberName(nameNode) {
  if (!nameNode || !ts.isComputedPropertyName(nameNode)) return null
  const expression = nameNode.expression
  if (!ts.isPropertyAccessExpression(expression)) return null
  if (!ts.isIdentifier(expression.expression) || expression.expression.text !== 'IpcChannel')
    return null
  return expression.name.text
}

/** `IpcChannel.Foo` 表达式 → `Foo`。 */
function readChannelReference(expression) {
  if (!expression || !ts.isPropertyAccessExpression(expression)) return null
  if (!ts.isIdentifier(expression.expression) || expression.expression.text !== 'IpcChannel')
    return null
  return expression.name.text
}

function findVariableInitializer(sourceFile, variableName) {
  let initializer = null

  const visit = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === variableName
    )
      initializer = node.initializer ?? null
    if (!initializer) ts.forEachChild(node, visit)
  }

  ts.forEachChild(sourceFile, visit)
  return initializer
}

/** 剥掉 `x as T` / `x satisfies T` 之类的包装，拿到真正的表达式。 */
function unwrapExpression(expression) {
  let current = expression
  while (
    current &&
    (ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isParenthesizedExpression(current))
  )
    current = current.expression
  return current
}

function collectRequestChannels() {
  const sourceFile = parseFile(CONTRACTS_PATH)
  const channels = []

  const visit = (node) => {
    if (
      ts.isTypeAliasDeclaration(node) &&
      node.name.text === RequestContractsTypeName &&
      ts.isTypeLiteralNode(node.type)
    ) {
      for (const member of node.type.members) {
        const channel = readChannelMemberName(member.name)
        if (channel) channels.push(channel)
      }
      return
    }
    ts.forEachChild(node, visit)
  }

  ts.forEachChild(sourceFile, visit)
  return channels
}

function collectEnumChannelNames() {
  const sourceFile = parseFile(CHANNELS_PATH)
  const names = new Set()

  const visit = (node) => {
    if (ts.isEnumDeclaration(node) && node.name.text === 'IpcChannel') {
      for (const member of node.members)
        if (ts.isIdentifier(member.name)) names.add(member.name.text)
      return
    }
    ts.forEachChild(node, visit)
  }

  ts.forEachChild(sourceFile, visit)
  return names
}

function collectHighRiskChannels() {
  const sourceFile = parseFile(SENDER_SECURITY_PATH)
  const initializer = unwrapExpression(findVariableInitializer(sourceFile, HighRiskSetName))
  if (!initializer || !ts.isNewExpression(initializer)) return null

  const [argument] = initializer.arguments ?? []
  if (!argument || !ts.isArrayLiteralExpression(argument)) return null

  const channels = []
  for (const element of argument.elements) {
    const channel = readChannelReference(element)
    // 名单里出现非 `IpcChannel.X` 的元素 = 这张表已经不是可机械判定的闭集，整条门作废比误判安全。
    if (!channel) return null
    channels.push(channel)
  }

  return channels
}

function collectSenderTrustExemptions() {
  const sourceFile = parseFile(SENDER_SECURITY_PATH)
  const initializer = unwrapExpression(
    findVariableInitializer(sourceFile, SenderTrustExemptMapName)
  )
  if (!initializer || !ts.isNewExpression(initializer)) return null

  const [argument] = initializer.arguments ?? []
  if (!argument) return []
  if (!ts.isArrayLiteralExpression(argument)) return null

  const entries = []
  for (const element of argument.elements) {
    if (!ts.isArrayLiteralExpression(element)) return null
    const [channelNode, reasonNode] = element.elements
    const channel = readChannelReference(channelNode)
    if (!channel) return null
    const reason =
      reasonNode &&
      (ts.isStringLiteral(reasonNode) || ts.isNoSubstitutionTemplateLiteral(reasonNode))
        ? reasonNode.text.trim()
        : ''
    entries.push({ channel, reason })
  }

  return entries
}

function collectSchemaChannels() {
  const sourceFile = parseFile(REQUEST_VALIDATION_PATH)
  const initializer = unwrapExpression(findVariableInitializer(sourceFile, SchemaRegistryName))
  if (!initializer || !ts.isObjectLiteralExpression(initializer)) return null

  const channels = new Set()
  const imports = new Map()
  for (const statement of sourceFile.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue
    for (const specifier of statement.importClause?.namedBindings?.elements ?? [])
      imports.set(specifier.name.text, {
        path: resolve(dirname(REQUEST_VALIDATION_PATH), `${statement.moduleSpecifier.text}.ts`),
        exported: specifier.propertyName?.text ?? specifier.name.text,
      })
  }
  for (const property of initializer.properties) {
    if (ts.isSpreadAssignment(property)) {
      if (!ts.isIdentifier(property.expression)) return null
      const imported = imports.get(property.expression.text)
      if (!imported) return null
      const domainSource = parseFile(imported.path)
      const domainRegistry = unwrapExpression(
        findVariableInitializer(domainSource, imported.exported)
      )
      if (!domainRegistry || !ts.isObjectLiteralExpression(domainRegistry)) return null
      for (const domainProperty of domainRegistry.properties) {
        const channel = readChannelMemberName(domainProperty.name)
        if (!channel || channels.has(channel)) return null
        channels.add(channel)
      }
      continue
    }
    if (!property.name) continue
    const channel = readChannelMemberName(property.name)
    if (!channel || channels.has(channel)) return null
    channels.add(channel)
  }

  return channels
}

function readLowRiskRegistry() {
  try {
    const parsed = JSON.parse(readFileSync(LOW_RISK_REGISTRY_PATH, 'utf8'))
    return parsed?.channels ?? {}
  } catch {
    // 登记表读不到就当空表（零基线硬门），不静默回落成「全部豁免」。
    return {}
  }
}

function readDisconnectedChannels() {
  try {
    return new Set(JSON.parse(readFileSync(DISCONNECTED_CHANNELS_PATH, 'utf8')).channels)
  } catch {
    // 名单读不到就当空表：所有高危通道照常要求 schema，不静默放宽。
    return new Set()
  }
}

const requestChannels = collectRequestChannels()
const enumChannelNames = collectEnumChannelNames()
const highRiskChannels = collectHighRiskChannels()
const senderTrustExemptions = collectSenderTrustExemptions()
const schemaChannels = collectSchemaChannels()

const structuralFailures = []
if (requestChannels.length === 0)
  structuralFailures.push(
    `${toPosix(CONTRACTS_PATH)}: 解析不到 ${RequestContractsTypeName} 的通道键集。`
  )
if (enumChannelNames.size === 0)
  structuralFailures.push(`${toPosix(CHANNELS_PATH)}: 解析不到 IpcChannel 枚举成员。`)
if (!highRiskChannels)
  structuralFailures.push(
    `${toPosix(SENDER_SECURITY_PATH)}: ${HighRiskSetName} 已不是可机械判定的 \`new Set([IpcChannel.X, ...])\` 闭集。`
  )
if (!senderTrustExemptions)
  structuralFailures.push(
    `${toPosix(SENDER_SECURITY_PATH)}: ${SenderTrustExemptMapName} 已不是可机械判定的 \`new Map([[IpcChannel.X, '理由'], ...])\`。`
  )
if (!schemaChannels)
  structuralFailures.push(
    `${toPosix(REQUEST_VALIDATION_PATH)}: 解析不到 ${SchemaRegistryName} 的通道键集。`
  )

if (structuralFailures.length > 0) {
  console.error('ipcRiskClassification 探针失败：安全名单的形态变了，机械门已失效。')
  for (const failure of structuralFailures) console.error(`  - ${failure}`)
  console.error('改动这些名单的形态时必须同步改这条门禁——不能让门禁静默失效。')
  process.exit(1)
}

const requestChannelSet = new Set(requestChannels)
const highRiskSet = new Set(highRiskChannels)
const lowRiskRegistry = readLowRiskRegistry()
const disconnectedChannels = readDisconnectedChannels()
const unclassifiedChannels = requestChannels
  .filter((channel) => !highRiskSet.has(channel) && !lowRiskRegistry[channel])
  .sort()

if (shouldUpdateRegistry) {
  const frozen = {}
  for (const channel of requestChannels.slice().sort()) {
    if (highRiskSet.has(channel)) continue
    frozen[channel] =
      lowRiskRegistry[channel] ??
      (schemaChannels.has(channel)
        ? '存量：已登记 zod 参数 schema，参数面已收窄；门禁引入时冻结为低危。'
        : '存量未逐条裁决：门禁引入时冻结为低危；新增通道必须写真实理由或进高危名单。')
  }
  writeFileSync(
    LOW_RISK_REGISTRY_PATH,
    `${JSON.stringify(
      {
        note: '低危 renderer request 通道登记表。key = IpcChannel 成员名，value = 判定为低危的理由（必填）。新增通道要么进 HighRiskRendererIpcChannels，要么在这里写清楚为什么它不需要 zod 参数 schema。',
        channels: frozen,
      },
      null,
      2
    )}\n`,
    'utf8'
  )
  console.log(
    `OK: 已把 ${Object.keys(frozen).length} 条低危通道写入 ${toPosix(LOW_RISK_REGISTRY_PATH)}。`
  )
  process.exit(0)
}

const violations = []

for (const channel of unclassifiedChannels)
  violations.push(
    `${channel}: 新增 request 通道未分级——要么加进 ${HighRiskSetName}（并补 zod schema），` +
      `要么在 ${toPosix(LOW_RISK_REGISTRY_PATH)} 里写明为什么它是低危。`
  )

for (const channel of [...highRiskSet].sort())
  if (!schemaChannels.has(channel) && !disconnectedChannels.has(channel))
    violations.push(
      `${channel}: 高危通道缺 zod 参数 schema，请在 ${toPosix(REQUEST_VALIDATION_PATH)} 的 ${SchemaRegistryName} 里补。`
    )

for (const channel of [...highRiskSet].sort()) {
  if (requestChannelSet.has(channel)) continue
  violations.push(
    `${channel}: 出现在 ${HighRiskSetName} 里，却不是 ${RequestContractsTypeName} 的通道` +
      `（${enumChannelNames.has(channel) ? '只在事件面存在' : '枚举里根本没有'}）——已登记是幻觉。`
  )
}

for (const channel of Object.keys(lowRiskRegistry).sort()) {
  const reason = String(lowRiskRegistry[channel] ?? '').trim()
  if (!reason) violations.push(`${channel}: 低危登记表里的理由为空，理由必填。`)
  if (highRiskSet.has(channel))
    violations.push(`${channel}: 同时出现在高危名单与低危登记表里，分级自相矛盾。`)
}

for (const { channel, reason } of senderTrustExemptions) {
  if (!reason)
    violations.push(
      `${channel}: ${SenderTrustExemptMapName} 的豁免理由为空——跳过来源校验必须写清楚为什么。`
    )
  if (!requestChannelSet.has(channel))
    violations.push(`${channel}: 来源信任豁免指向一条不存在的 request 通道。`)
}

const staleLowRiskChannels = Object.keys(lowRiskRegistry)
  .filter((channel) => !requestChannelSet.has(channel))
  .sort()

if (violations.length > 0) {
  console.error(`ipcRiskClassification 探针失败：${violations.length} 条。`)
  for (const violation of violations) console.error(`  - ${violation}`)
  process.exit(1)
}

if (staleLowRiskChannels.length > 0) {
  // 棘轮只管「不许涨」；通道被删掉后残留的登记条目不阻断，提示清理即可。
  console.log(
    `ipcRiskClassification: 低危登记表有 ${staleLowRiskChannels.length} 条已删除通道的残留` +
      `（${staleLowRiskChannels.join(', ')}），请跑 \`bun run scripts:run check:ipc-risk:update\` 清理。`
  )
}

console.log(
  `OK: ipcRiskClassification 通过——${requestChannels.length} 条 request 通道全部已分级` +
    `（高危 ${highRiskSet.size} 条、低危登记 ${Object.keys(lowRiskRegistry).length} 条），` +
    `高危通道 zod schema 齐备，来源信任豁免 ${senderTrustExemptions.length} 条。`
)
