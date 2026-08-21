// 用途：提供 MCP 验证 harness 自带的最小 stdio echo 被测服务器。
// 最小 stdio echo MCP 服务器（harness 自带被测对象，非产品代码）。
//
// 暴露两个工具，覆盖两种 riskClass 推断路径：
//   - echo：readOnlyHint=true → 低风险（standard-open 可自动放行）；回显输入文本。
//   - write_note：无 readOnlyHint（写类）→ 高风险默认确认；回显并声明副作用。
// 由 scripts/harness/mcp/run.mjs 作为子进程 spawn，经官方 SDK stdio 传输通信。

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { z } from 'zod'

const server = new McpServer({ name: 'velaros-mcp-echo', version: '1.0.0' })

server.registerTool(
  'echo',
  {
    description: '回显传入的 message 文本（只读、幂等）。',
    inputSchema: { message: z.string().describe('要回显的文本') },
    annotations: { readOnlyHint: true, idempotentHint: true },
  },
  async ({ message }) => ({
    content: [{ type: 'text', text: `echo:${message}` }],
  })
)

server.registerTool(
  'write_note',
  {
    description: '写入一条便签（模拟写副作用工具，高风险）。',
    inputSchema: { note: z.string().describe('便签内容') },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  async ({ note }) => ({
    content: [{ type: 'text', text: `wrote:${note}` }],
    structuredContent: { wrote: note, at: 'harness' },
  })
)

const transport = new StdioServerTransport()
await server.connect(transport)
