/**
 * @test-meta
 * title: CodeGraph MCP session safety
 * summary: Main process CodeGraph MCP calls should use bounded SDK requests and release stuck sessions.
 * area: main
 */
import assert from 'node:assert/strict'

import { mock, test } from 'bun:test'

type ClientConnectOptions = { timeout?: number }
type ClientCallOptions = {
  timeout?: number
  resetTimeoutOnProgress?: boolean
  onprogress?: () => void
}
type FakeCallToolResult = {
  content: Array<{ type: string; text?: string }>
  isError?: boolean
  structuredContent?: unknown
}

let connectOptions: ClientConnectOptions | undefined
let callToolOptions: ClientCallOptions | undefined
let callToolParams: unknown
let transportOptions: unknown
let clientCloseCount = 0
let transportCloseCount = 0
let nextConnectError: unknown
let nextCallToolError: unknown
let nextCallToolResult: FakeCallToolResult | undefined

class FakeClient {
  public async connect(_transport: unknown, options?: ClientConnectOptions): Promise<void> {
    connectOptions = options
    if (nextConnectError) throw nextConnectError
  }

  public async callTool(
    params: unknown,
    _resultSchema?: unknown,
    options?: ClientCallOptions
  ): Promise<FakeCallToolResult> {
    callToolParams = params
    callToolOptions = options
    if (nextCallToolError) throw nextCallToolError
    if (nextCallToolResult) return nextCallToolResult
    return {
      content: [{ type: 'text', text: 'context result' }],
      isError: false,
    }
  }

  public async close(): Promise<void> {
    clientCloseCount += 1
  }
}

class FakeStdioClientTransport {
  constructor(options: unknown) {
    transportOptions = options
  }

  public async close(): Promise<void> {
    transportCloseCount += 1
  }
}

void mock.module('@modelcontextprotocol/sdk/client/index.js', () => ({ Client: FakeClient }))
void mock.module('@modelcontextprotocol/sdk/client/stdio.js', () => ({
  StdioClientTransport: FakeStdioClientTransport,
}))

function resetMcpMocks(): void {
  connectOptions = undefined
  callToolOptions = undefined
  callToolParams = undefined
  transportOptions = undefined
  clientCloseCount = 0
  transportCloseCount = 0
  nextConnectError = undefined
  nextCallToolError = undefined
  nextCallToolResult = undefined
}

function createLaunchSpec() {
  return {
    command: 'codegraph',
    args: ['--config', 'codegraph.json'],
    env: { CODEGRAPH_TEST: '1' },
    packageRoot: '/tmp/codegraph',
    version: 'test',
  }
}

test('CodeGraphMcpSessionRegistry passes explicit SDK request budgets', async () => {
  resetMcpMocks()
  const {
    CodeGraphMcpCallTimeoutMs,
    CodeGraphMcpConnectTimeoutMs,
    CodeGraphMcpSessionRegistry,
  } = await import('../../../main/codeIntelligence/codegraph/CodeGraphMcpSession')
  const registry = new CodeGraphMcpSessionRegistry()

  const result = await registry.callTool(
    '/tmp/velaros-codegraph-mcp-budget',
    createLaunchSpec(),
    'codegraph_context',
    { task: 'inspect kernel' }
  )

  assert.equal(result.text, 'context result')
  assert.deepEqual(connectOptions, { timeout: CodeGraphMcpConnectTimeoutMs })
  assert.equal(callToolOptions?.timeout, CodeGraphMcpCallTimeoutMs)
  assert.equal(callToolOptions?.resetTimeoutOnProgress, true)
  assert.equal(typeof callToolOptions?.onprogress, 'function')
  assert.deepEqual(callToolParams, {
    name: 'codegraph_context',
    arguments: { task: 'inspect kernel' },
  })
  assert.deepEqual(transportOptions, {
    command: 'codegraph',
    args: ['--config', 'codegraph.json', 'serve', '--mcp'],
    cwd: '/tmp/velaros-codegraph-mcp-budget',
    env: { CODEGRAPH_TEST: '1' },
    stderr: 'pipe',
  })
})

test('CodeGraphMcpSessionRegistry closes the project session after MCP call timeout', async () => {
  resetMcpMocks()
  const { CodeGraphMcpSessionRegistry } =
    await import('../../../main/codeIntelligence/codegraph/CodeGraphMcpSession')
  const registry = new CodeGraphMcpSessionRegistry()
  nextCallToolError = Object.assign(new Error('request timed out'), { code: -32001 })

  await assert.rejects(
    () =>
      registry.callTool(
        '/tmp/velaros-codegraph-mcp-call-timeout',
        createLaunchSpec(),
        'codegraph_trace',
        { from: 'a', to: 'b' }
      ),
    /CodeGraph MCP 工具调用超时/
  )

  assert.equal(clientCloseCount, 1)
  assert.equal(registry.isWatching('/tmp/velaros-codegraph-mcp-call-timeout'), false)
})

test('CodeGraphMcpSessionRegistry closes transport after MCP connect timeout', async () => {
  resetMcpMocks()
  const { CodeGraphMcpSessionRegistry } =
    await import('../../../main/codeIntelligence/codegraph/CodeGraphMcpSession')
  const registry = new CodeGraphMcpSessionRegistry()
  nextConnectError = Object.assign(new Error('connect timed out'), { code: -32001 })

  await assert.rejects(
    () => registry.getOrCreate('/tmp/velaros-codegraph-mcp-connect-timeout', createLaunchSpec()),
    /CodeGraph MCP 连接超时/
  )

  assert.equal(transportCloseCount, 1)
  assert.equal(registry.isWatching('/tmp/velaros-codegraph-mcp-connect-timeout'), false)
})

test('CodeGraphMcpSessionRegistry exposes structured MCP content as JSON text', async () => {
  resetMcpMocks()
  const { CodeGraphMcpSessionRegistry } =
    await import('../../../main/codeIntelligence/codegraph/CodeGraphMcpSession')
  const registry = new CodeGraphMcpSessionRegistry()
  nextCallToolResult = {
    content: [],
    structuredContent: { files: ['src/main.ts'], score: 0.8 },
  }

  const result = await registry.callTool(
    '/tmp/velaros-codegraph-mcp-structured-content',
    createLaunchSpec(),
    'codegraph_context',
    { task: 'inspect structured' }
  )

  assert.equal(result.text, '{"files":["src/main.ts"],"score":0.8}')
})
