// 单个 MCP 服务器的工具来源（desktop 装配面）：把 agent-runtime 翻译出的标准工具包成
// ToolProvider（kind:'mcp'），交 ToolRegistry.registerProvider 纳管。kind:'mcp' 使注册面跳过
// 内置工具的七段式结构描述校验，故 MCP 的纯文本描述可直接注册（见 ToolRegistry L587）。

import type { TranslatedMcpTool } from '@velaros-ai/agent-runtime'

import type { ToolProvider, ToolRegistration } from '../Provider'

export class McpToolProvider implements ToolProvider {
  public readonly kind = 'mcp' as const

  constructor(
    private readonly serverName: string,
    private readonly translated: readonly TranslatedMcpTool[]
  ) {}

  public get id(): string {
    return `mcp:${this.serverName}`
  }

  public get label(): string {
    return `MCP · ${this.serverName}`
  }

  public listTools(): Iterable<ToolRegistration> {
    return this.translated.map((entry) => ({
      name: entry.name,
      tool: entry.tool,
      categoryId: entry.categoryId,
    }))
  }
}
