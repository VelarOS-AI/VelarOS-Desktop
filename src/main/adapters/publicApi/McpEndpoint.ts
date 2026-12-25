/** 无状态 MCP 适配器。每次请求独立装配，SDK 不持有应用凭据。 */
import type { IncomingMessage } from 'node:http'
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import {
  CallToolRequestSchema,
  ListToolsRequestSchema,
  type Tool,
  ToolSchema,
  ErrorCode,
  McpError,
} from '@modelcontextprotocol/sdk/types.js'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Log, isArray, isString } from '@velaros-ai/velaros/core'
import { z } from 'zod'

import { type PublicApiMatch, type RegisteredPublicApiOperation } from './PublicApiCapabilities'

interface McpAccess {
  routes(): RegisteredPublicApiOperation[]
  invoke(match: PublicApiMatch, data: unknown): Promise<unknown>
}

function toolFor({ operation }: RegisteredPublicApiOperation): Tool {
  const body = operation.input
  if (!(body instanceof z.ZodObject)) throw new AppError('VALIDATION', 'Expected an object schema.')
  const input = operation.byId ? body.extend({ id: z.string().min(1) }) : body
  return ToolSchema.parse({
    name: operation.mcp.name,
    description: operation.mcp.description,
    inputSchema: { ...z.toJSONSchema(input), type: 'object' },
    annotations: { readOnlyHint: operation.mcp.readOnly === true },
  })
}

function matchTool(route: RegisteredPublicApiOperation, args: Record<string, unknown>) {
  const { id, ...others } = args
  const parameter = route.operation.byId
  if (parameter && (!isString(id) || !route.resource?.matchesId(id)))
    throw new McpError(ErrorCode.InvalidParams, 'Invalid resource ID.')
  return {
    match: { route, resourceId: parameter && isString(id) ? id : undefined },
    data: parameter ? others : args,
  }
}

export async function handleMcpRequest(request: IncomingMessage, data: unknown, access: McpAccess) {
  // 只接受单条消息，禁止一个 HTTP 请求内的并发操作共享授权上下文。
  if (isArray(data))
    return {
      status: 400,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: null,
        error: { code: ErrorCode.InvalidRequest, message: 'Expected a single message.' },
      }),
    }
  const server = new Server(
    { name: 'velaros-desktop', version: '1.0.0' },
    { capabilities: { tools: {} } }
  )
  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: access.routes().map(toolFor),
  }))
  server.setRequestHandler(CallToolRequestSchema, async ({ params }) => {
    const route = access.routes().find(({ operation }) => operation.mcp.name === params.name)
    if (!route) throw new McpError(ErrorCode.InvalidParams, 'Unknown or unavailable tool.')
    const { match, data } = matchTool(route, params.arguments ?? {})
    try {
      const result = await access.invoke(match, data)
      return {
        content: [
          { type: 'text', text: JSON.stringify(result === undefined ? { ok: true } : result) },
        ],
      }
    } catch (error) {
      if (!(error instanceof AppError)) Log.tag('McpEndpoint').caught('MCP 工具调用失败', error)
      const code = error instanceof AppError ? error.code : 'EXECUTION_FAILED'
      return { isError: true, content: [{ type: 'text', text: code }] }
    }
  })
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  })
  const headers = new Headers()
  for (const key of ['accept', 'content-type', 'mcp-protocol-version']) {
    const value = request.headers[key]
    if (isString(value)) headers.set(key, value)
  }
  const message = new Request('http://127.0.0.1/mcp', { method: 'POST', headers })
  try {
    await server.connect(transport)
    const response = await transport.handleRequest(message, { parsedBody: data })
    return { status: response.status, body: await response.text() }
  } finally {
    await server.close()
  }
}
