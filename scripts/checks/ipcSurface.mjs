#!/usr/bin/env node
// 用途：守 IPC 面不留死接口——每条通道两侧都要有人用，渲染端门面的每个方法都要有调用方（零容忍）。
//
// 别的门各管一层：死导出看标识符，走不到的源文件看文件。一条「主进程注册了处理器、渲染端没人调」的通道
// 它们都看不见——契约表、参数 schema、风险名单、门面各自引用着它，每一处都「有人用」。这道门按通道把两侧对起来。
//
// 判据：
//  ① IpcChannel 的成员与请求、事件两张契约表的键一一对应；
//  ② 每条通道在主进程（src/main）与渲染侧（src/renderer、src/preload）都要作为调用实参出现：
//     主进程注册处理器或向窗口发送，渲染侧发起请求或订阅。只出现在表里（契约、schema、风险名单）不算；
//  ③ 渲染端契约方法表（RendererIpcMethodTable）的每个成员都被某个域挑中
//     （门面与各域挑选是否一致由 `satisfies RendererIpcApi` 在类型检查时管）；
//  ④ 门面（src/renderer/src/ipc/index.ts 的 rendererIpc）的每个叶子方法，名字要在渲染进程别的源文件里出现。
//     按名字找：同名的别的标识符会让它漏报，不会误报。
//
// 红了就把这条接口从门面一路删到主进程的服务方法，或者把用它的地方接上。
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../..')
const ChannelsPath = 'packages/ipc/src/channels.ts'
const ContractsPath = 'packages/ipc/src/contracts.ts'
const RendererContractPath = 'packages/ipc/src/rendererIpcContract.ts'
const FacadePath = 'src/renderer/src/ipc/index.ts'
const MainRoots = ['src/main']
const RendererRoots = ['src/renderer', 'src/preload']

function parse(path) {
  return ts.createSourceFile(
    path,
    readFileSync(resolve(ROOT_DIR, path), 'utf8'),
    ts.ScriptTarget.Latest,
    true
  )
}

function listSources(roots) {
  return execFileSync(
    'git',
    ['ls-files', '-z', '--cached', '--others', '--exclude-standard', ...roots],
    { cwd: ROOT_DIR, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }
  )
    .split('\0')
    .filter(
      (path) =>
        /\.(?:ts|tsx)$/u.test(path) &&
        !path.endsWith('.d.ts') &&
        existsSync(resolve(ROOT_DIR, path))
    )
}

function walk(node, visit) {
  visit(node)
  ts.forEachChild(node, (child) => walk(child, visit))
}

/** `IpcChannel.Foo` → `Foo`；别的表达式返回 null。 */
function readChannelReference(node) {
  return ts.isPropertyAccessExpression(node) &&
    ts.isIdentifier(node.expression) &&
    node.expression.text === 'IpcChannel'
    ? node.name.text
    : null
}

function collectEnumMembers() {
  const members = []
  walk(parse(ChannelsPath), (node) => {
    if (ts.isEnumDeclaration(node) && node.name.text === 'IpcChannel')
      for (const member of node.members) members.push(member.name.getText())
  })
  return members
}

function collectContractKeys(typeName) {
  const keys = []
  walk(parse(ContractsPath), (node) => {
    if (
      ts.isTypeAliasDeclaration(node) &&
      node.name.text === typeName &&
      ts.isTypeLiteralNode(node.type)
    )
      for (const member of node.type.members) {
        const channel =
          member.name && ts.isComputedPropertyName(member.name)
            ? readChannelReference(member.name.expression)
            : null
        if (channel) keys.push(channel)
      }
  })
  return keys
}

/** 这些源文件里作为调用实参出现过的通道。 */
function collectCalledChannels(roots) {
  const channels = new Set()
  for (const path of listSources(roots))
    walk(parse(path), (node) => {
      const channel = readChannelReference(node)
      if (channel && ts.isCallExpression(node.parent) && node.parent.arguments.includes(node))
        channels.add(channel)
    })
  return channels
}

function collectMethodTable() {
  const members = []
  const picked = new Set()
  const collectPicked = (type) => {
    if (ts.isUnionTypeNode(type)) type.types.forEach(collectPicked)
    else if (ts.isLiteralTypeNode(type) && ts.isStringLiteral(type.literal))
      picked.add(type.literal.text)
  }
  walk(parse(RendererContractPath), (node) => {
    if (ts.isInterfaceDeclaration(node) && node.name.text === 'RendererIpcMethodTable')
      for (const member of node.members) if (member.name) members.push(member.name.getText())
    if (ts.isTypeReferenceNode(node) && node.typeName.getText() === 'RendererIpcMethodPick')
      node.typeArguments?.forEach(collectPicked)
  })
  return { members, picked }
}

function collectFacadeLeaves() {
  const leaves = []
  const collect = (literal, path) => {
    for (const property of literal.properties) {
      if (!property.name) continue
      const name = property.name.getText()
      if (ts.isPropertyAssignment(property) && ts.isObjectLiteralExpression(property.initializer))
        collect(property.initializer, [...path, name])
      else leaves.push({ name, path: [...path, name].join('.') })
    }
  }
  walk(parse(FacadePath), (node) => {
    if (!ts.isVariableDeclaration(node) || node.name.getText() !== 'rendererIpc') return
    let initializer = node.initializer
    while (
      initializer &&
      (ts.isAsExpression(initializer) ||
        ts.isSatisfiesExpression(initializer) ||
        ts.isParenthesizedExpression(initializer))
    )
      initializer = initializer.expression
    if (initializer && ts.isObjectLiteralExpression(initializer)) collect(initializer, [])
  })
  return leaves
}

const failures = []
const enumMembers = collectEnumMembers()
const requestChannels = collectContractKeys('IpcRequestContracts')
const eventChannels = collectContractKeys('IpcEventContracts')
const contractChannels = new Set([...requestChannels, ...eventChannels])
const { members: tableMembers, picked } = collectMethodTable()
const facadeLeaves = collectFacadeLeaves()

if (
  enumMembers.length === 0 ||
  requestChannels.length === 0 ||
  eventChannels.length === 0 ||
  tableMembers.length === 0 ||
  facadeLeaves.length === 0
) {
  console.error(
    'ipcSurface: 解析不到 IpcChannel、契约表、方法表或门面——它们的写法变了，先更新这道门的解析。'
  )
  process.exit(1)
}

for (const member of enumMembers)
  if (!contractChannels.has(member))
    failures.push(`${ChannelsPath} :: ${member} 在请求、事件契约表里都没有键。`)
for (const channel of contractChannels)
  if (!enumMembers.includes(channel))
    failures.push(`${ContractsPath} :: ${channel} 不是 IpcChannel 的成员。`)

const mainChannels = collectCalledChannels(MainRoots)
const rendererChannels = collectCalledChannels(RendererRoots)
for (const channel of requestChannels) {
  if (!mainChannels.has(channel)) failures.push(`${channel}：请求通道，主进程没有注册处理器。`)
  if (!rendererChannels.has(channel)) failures.push(`${channel}：请求通道，渲染侧没有发起方。`)
}
for (const channel of eventChannels) {
  if (!mainChannels.has(channel)) failures.push(`${channel}：事件通道，主进程没有发送方。`)
  if (!rendererChannels.has(channel)) failures.push(`${channel}：事件通道，渲染侧没有订阅方。`)
}

for (const member of tableMembers)
  if (!picked.has(member))
    failures.push(`${RendererContractPath} :: ${member} 在方法表里，却没有哪个域挑它。`)

const rendererTexts = listSources(['src/renderer'])
  .filter((path) => path !== FacadePath)
  .map((path) => readFileSync(resolve(ROOT_DIR, path), 'utf8'))
for (const leaf of facadeLeaves) {
  const mention = new RegExp(`\\b${leaf.name}\\b`, 'u')
  if (!rendererTexts.some((text) => mention.test(text)))
    failures.push(`${FacadePath} :: rendererIpc.${leaf.path} 在渲染进程里没有调用方。`)
}

if (failures.length > 0) {
  console.error(
    'ipcSurface 探针失败：下面的 IPC 接口只剩一侧在用。把它从门面一路删到主进程的服务方法，或者把用它的地方接上。'
  )
  for (const failure of failures) console.error(`  - ${failure}`)
  process.exit(1)
}

console.log(
  `OK: ipcSurface 通过——${requestChannels.length} 条请求通道、${eventChannels.length} 条事件通道两侧都有人用，` +
    `门面 ${facadeLeaves.length} 个方法都有调用方。`
)
