// MCP 服务器生命周期编排（desktop 装配面）。
//
// start：读数据根 config 的 mcpServers → 逐个连接（stdio）→ 列表 → 翻译 → 注册 provider；
//   单个 server 起不来 = 该组工具缺席 + 日志，不 brick 主链路（失败降级）。
// stop：卸载 provider（工具目录变化经注册面反映，catalogRevision 自然递增）+ 关闭连接。
// 结构性变更（增删 server）在下次启动生效——连接是进程外 spawn，非热配置。

import {
  McpClientConnection,
  type McpConnectionSpec,
  type TranslatedMcpTool,
  translateMcpTool,
} from '@velaros-ai/agent-runtime'
import { isEmpty, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { McpServerConfig } from '@velaros-ai/core/types'

import type { ToolRegistry } from '../ToolRegistry'

import { McpToolProvider } from './McpToolProvider'

interface McpActiveServer {
  connection: McpClientConnection
  providerId: string
}

export class McpServerManager {
  private readonly log = Log.tag('McpServerManager')
  private readonly active = new Map<string, McpActiveServer>()
  private started = false

  constructor(
    private readonly toolRegistry: ToolRegistry,
    private readonly readServers: () => readonly McpServerConfig[]
  ) {}

  /** 连接所有启用的 MCP 服务器并注册其工具；幂等，失败逐个降级不 brick。 */
  public async start(): Promise<void> {
    if (this.started) return
    this.started = true

    const servers = this.readServers().filter((server) => server.enabled)
    if (isEmpty(servers)) return

    await Promise.all(servers.map((server) => this.startServer(server)))
    this.log.info('mcp servers started', {
      registered: this.active.size,
      requested: servers.length,
    })
  }

  private async startServer(config: McpServerConfig): Promise<void> {
    if (this.active.has(config.name)) return

    const spec: McpConnectionSpec = {
      command: config.command,
      args: config.args,
      env: config.env,
      cwd: config.cwd,
    }
    const connection = new McpClientConnection(config.name, spec)
    try {
      await connection.connect()
      const descriptors = await connection.listTools()
      const translated: TranslatedMcpTool[] = descriptors.map((descriptor) =>
        translateMcpTool({
          connection,
          serverName: config.name,
          descriptor,
          autoApprove: config.autoApprove,
        })
      )
      const provider = new McpToolProvider(config.name, translated)
      this.toolRegistry.registerProvider(provider)
      this.active.set(config.name, { connection, providerId: provider.id })
      this.log.info('mcp server registered', {
        server: config.name,
        tools: translated.length,
      })
    } catch (error) {
      // 失败降级：该组工具缺席 + 日志，不 brick 主链路。
      await connection.close()
      this.log.warn('mcp server unavailable, skipped', {
        server: config.name,
        error: AppError.getMessage(error),
      })
    }
  }

  /** 卸载所有 MCP provider 并关闭连接（应用退出 / 重载时调用）。 */
  public async stop(): Promise<void> {
    const entries = [...this.active.values()]
    this.active.clear()
    this.started = false

    await Promise.all(
      entries.map(async ({ connection, providerId }) => {
        try {
          this.toolRegistry.unregisterProvider(providerId)
        } catch (error) {
          this.log.warn('mcp provider unregister failed', {
            providerId,
            error: AppError.getMessage(error),
          })
        }
        await connection.close()
      })
    )
  }
}
