// MCP 接入通道工程级验证 harness（无 E2E；跑通即证明适配器契约）。
//
// 链路：spawn 自带 stdio echo MCP server → 连接 → 列表 → 翻译（MCP inputSchema→zod、名字加
// server 前缀）→ 注册进真实 desktop ToolRegistry → 经「与 ToolExecutor 同一调用点」的
// tool.execute(args, ctx) 调用 → 断言结果信封 + ApprovalPort 三种放行场景（自动放行/确认放行/
// 拒绝跳过/白名单）。
//
// 关键等价：ToolExecutor 真正执行工具的调用点是 ExecutionPolicy.executePrepared 里的
// `prepared.tool.execute(parseResult.data, prepared.toolContext)`
// （packages/agent-runtime/src/tools/ExecutionPolicy.ts）。本 harness 从真实 ToolRegistry 解析出
// 同一个 VelaTool 并以相同签名调用其 execute，即验证标准单执行路 + ApprovalPort 门控，
// 不重复搭建编排层（并发/物化/事件）——那些非适配器代码。
//
// 运行：`bun tools/mcp-harness/run.mjs`（前置：已 bun install；无需 app 运行）。

import { fileURLToPath } from 'node:url'

// kernel 簇拆仓(2026-07-24 K2)后经 file: 安装的 dist 门面导入,不再走仓内 src 深路径。
import { McpClientConnection, translateMcpTool } from '@velaros/agent-runtime'

import { McpToolProvider } from '../../apps/desktop/src/main/tools/mcp/McpToolProvider.ts'
import { ToolRegistry } from '../../apps/desktop/src/main/tools/ToolRegistry.ts'

const echoServerPath = fileURLToPath(new URL('./echo-server.mjs', import.meta.url))

let failures = 0
const results = []
function check(label, condition, detail = '') {
  const ok = !!condition
  if (!ok) failures += 1
  results.push({ label, ok, detail })
  console.info(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  — ${detail}` : ''}`)
}

/** 记录审批征询的 ApprovalPort 桩；decision 决定放行与否。 */
function makeApprovalPort(decision) {
  const calls = []
  return {
    calls,
    port: {
      async awaitConfirmation(message, _signal, options) {
        calls.push({ message, options })
        if (!decision.approved) throw new Error('denied')
      },
      async awaitConfirmationDecision(message, _signal, options) {
        calls.push({ message, options })
        return { approved: decision.approved, message: decision.message ?? null, autoApproved: false }
      },
    },
  }
}

function makeCtx(approvalPort) {
  return { approval: approvalPort, abortSignal: new AbortController().signal }
}

async function main() {
  const connection = new McpClientConnection(
    'echo',
    { command: process.execPath, args: [echoServerPath], env: {}, cwd: null },
    { connectTimeoutMs: 20_000, callTimeoutMs: 20_000 }
  )

  try {
    // 1) 连接 + 列表
    await connection.connect()
    check('connect: server connected', connection.isConnected)

    const descriptors = await connection.listTools()
    const byName = new Map(descriptors.map((d) => [d.name, d]))
    check('listTools: two tools returned', descriptors.length === 2, `got ${descriptors.length}`)
    check('listTools: echo present + readOnly annotation', byName.get('echo')?.annotations.readOnlyHint === true)
    check('listTools: write_note present + not readOnly', byName.get('write_note')?.annotations.readOnlyHint === false)

    // 2) 翻译（名字前缀 + schema + role + 风险推断）
    const translatedEcho = translateMcpTool({
      connection,
      serverName: 'echo',
      descriptor: byName.get('echo'),
      autoApprove: false,
    })
    check('translate: name prefixed mcp__echo__echo', translatedEcho.name === 'mcp__echo__echo', translatedEcho.name)
    check('translate: category general', translatedEcho.categoryId === 'general')
    check('translate: role inspect for readOnly', translatedEcho.tool.role === 'inspect')
    check(
      'translate: schema exposes message param',
      translatedEcho.tool.schema.safeParse({ message: 'hi' }).success === true
    )

    // 3) 注册进真实 desktop ToolRegistry（provider kind:'mcp' → 跳过七段式结构描述校验）
    const registry = new ToolRegistry()
    const descriptorsToRegister = descriptors.map((descriptor) =>
      translateMcpTool({ connection, serverName: 'echo', descriptor, autoApprove: ['echo'] })
    )
    const provider = new McpToolProvider('echo', descriptorsToRegister)
    registry.registerProvider(provider)
    check('register: both tools registered', registry.names.length === 2, registry.names.join(','))
    check('register: provider kind is mcp', registry.providerDescriptors.some((p) => p.kind === 'mcp' && p.id === 'mcp:echo'))
    // getDescriptor 走 structureDescription 路径——纯文本 MCP 描述不得 throw。
    let descriptorOk = true
    try {
      registry.getDescriptor('mcp__echo__echo')
    } catch {
      descriptorOk = false
    }
    check('register: plain description survives request path (no throw)', descriptorOk)

    // 4) 经「与 ToolExecutor 同一调用点」执行 + ApprovalPort 场景
    const registeredEcho = registry.get('mcp__echo__echo')
    const registeredWrite = registry.get('mcp__echo__write_note')
    check('resolve: echo tool retrievable from registry', typeof registeredEcho?.execute === 'function')

    // 4a) 白名单自动放行（autoApprove:['echo']）→ echo 免确认，结果信封=回显文本
    const approveAll = makeApprovalPort({ approved: true })
    const echoResult = await registeredEcho.execute({ message: 'ping' }, makeCtx(approveAll.port))
    check('exec: echo whitelisted auto-approved (no approval consulted)', approveAll.calls.length === 0)
    check('exec: echo result envelope = echoed text', echoResult === 'echo:ping', JSON.stringify(echoResult))

    // 4b) 非白名单 + 确认放行（write_note 未在白名单）→ 征询后放行，结构化信封回传
    const writeResult = await registeredWrite.execute({ note: 'buy milk' }, makeCtx(approveAll.port))
    check('exec: write_note gated → approval consulted', approveAll.calls.length === 1)
    check(
      'exec: write_note riskScope carries server:tool',
      approveAll.calls[0]?.options?.riskScope === 'mcp:echo:write_note',
      approveAll.calls[0]?.options?.riskScope
    )
    check('exec: write_note high risk', approveAll.calls[0]?.options?.approvalRisk === 'high')
    check(
      'exec: write_note structured envelope',
      writeResult && typeof writeResult === 'object' && writeResult.wrote === 'buy milk',
      JSON.stringify(writeResult)
    )

    // 4c) 拒绝 → 结构化 skipped 信封（不抛，会话优雅延续）
    const denyPort = makeApprovalPort({ approved: false, message: '用户拒绝' })
    const deniedResult = await registeredWrite.execute({ note: 'nope' }, makeCtx(denyPort.port))
    check(
      'exec: denied → skipped envelope (no throw)',
      deniedResult && deniedResult.skipped === true && deniedResult.tool === 'write_note',
      JSON.stringify(deniedResult)
    )

    // 5) 卸载 provider（工具目录变化经注册面反映）
    registry.unregisterProvider('mcp:echo')
    check('unregister: provider tools removed', registry.names.length === 0)
  } finally {
    await connection.close()
  }
}

main()
  .then(() => {
    console.info(`\n${failures === 0 ? 'ALL PASS' : 'FAILURES'}: ${results.filter((r) => r.ok).length}/${results.length} checks`)
    process.exit(failures === 0 ? 0 : 1)
  })
  .catch((error) => {
    console.error('HARNESS ERROR:', error)
    process.exit(1)
  })
