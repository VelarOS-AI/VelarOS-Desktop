// MCP 服务器生命周期编排（desktop 装配面）。
//
// start：连接并列出完整工具后注册；连接关闭先撤回工具，再有界重连。
// stop：同步封闭注册与重连入口，关闭并等待所有活动/启动中连接释放。
// 结构性变更（增删 server）在下次启动生效——连接是进程外 spawn，非热配置。

import {
  McpClientConnection,
  type McpConnectionSpec,
  type TranslatedMcpTool,
  translateMcpTool,
} from '@velaros-ai/agent/mcp'
import { isEmpty, Log } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { TimerScope } from '@velaros-ai/core/utils/TimerScope'

import type { McpServerConfig } from '@velaros/ipc'

import type { ToolRegistry } from '../ToolRegistry'

import { McpToolProvider } from './McpToolProvider'

const StableConnectionMs = 60_000

interface McpActiveServer {
  connection: McpManagedConnection
  providerId: string
  generation: number
  config: McpServerConfig
  registered: boolean
  connectedAt: Nullable<number>
}

type McpManagedConnection = Pick<
  McpClientConnection,
  'connect' | 'close' | 'listTools' | 'callTool' | 'isConnected'
>

interface McpServerManagerOptions {
  reconnectDelayMs?: number
  maxReconnectAttempts?: number
  now?: () => number
  createConnection?: (
    name: string,
    spec: McpConnectionSpec,
    onClose: () => void
  ) => McpManagedConnection
}

export class McpServerManager {
  private readonly log = Log.tag('McpServerManager')
  private readonly active = new Map<string, McpActiveServer>()
  private readonly pending = new Set<Promise<void>>()
  private readonly reconnectAttempts = new Map<string, number>()
  private reconnectTimers = new TimerScope({ name: 'McpServerManager' })
  private started = false
  private generation = 0
  private stopping: Nullable<Promise<void>> = null

  constructor(
    private readonly toolRegistry: ToolRegistry,
    private readonly readServers: () => readonly McpServerConfig[],
    private readonly options: McpServerManagerOptions = {}
  ) {}

  /** 连接所有启用的 MCP 服务器并注册其工具；幂等，失败逐个降级不 brick。 */
  public async start(): Promise<void> {
    if (this.stopping) await this.stopping
    if (this.started) {
      await Promise.allSettled([...this.pending])
      return
    }
    this.started = true
    const generation = ++this.generation
    if (this.reconnectTimers.isDisposed)
      this.reconnectTimers = new TimerScope({ name: 'McpServerManager' })
    this.reconnectAttempts.clear()

    const servers = this.readServers().filter((server) => server.enabled)
    if (isEmpty(servers)) return

    await Promise.all(servers.map((server) => this.startServer(server, generation)))
    if (!this.started || this.generation !== generation) return
    this.log.info('mcp servers started', {
      registered: this.active.size,
      requested: servers.length,
    })
  }

  private startServer(config: McpServerConfig, generation: number): Promise<void> {
    if (!this.started || this.generation !== generation || this.active.has(config.name))
      return Promise.resolve()

    const spec: McpConnectionSpec = {
      command: config.command,
      args: config.args,
      env: config.env,
      cwd: config.cwd,
    }
    const onClose = () => this.handleConnectionClosed(entry)
    const connection = this.options.createConnection
      ? this.options.createConnection(config.name, spec, onClose)
      : new McpClientConnection(config.name, spec, { onClose })
    const entry: McpActiveServer = {
      connection,
      providerId: `mcp:${config.name}`,
      generation,
      config,
      registered: false,
      connectedAt: null,
    }
    this.active.set(config.name, entry)
    const starting = this.connectServer(entry).finally(() => this.pending.delete(starting))
    this.pending.add(starting)
    return starting
  }

  private isCurrent(entry: McpActiveServer): boolean {
    return (
      this.started &&
      this.generation === entry.generation &&
      this.active.get(entry.config.name) === entry
    )
  }

  private async connectServer(entry: McpActiveServer): Promise<void> {
    const { connection, config } = entry
    try {
      await connection.connect()
      if (!this.isCurrent(entry)) return
      const descriptors = await connection.listTools()
      if (!this.isCurrent(entry) || !connection.isConnected) return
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
      entry.registered = true
      entry.connectedAt = this.now()
      this.log.info('mcp server registered', {
        server: config.name,
        tools: translated.length,
      })
    } catch (error) {
      // 失败降级：该组工具缺席 + 日志，不 brick 主链路。
      this.log.warn('mcp server unavailable, skipped', {
        server: config.name,
        error: AppError.getMessage(error),
      })
    } finally {
      if (!entry.registered || !this.isCurrent(entry)) {
        const retry = this.isCurrent(entry)
        if (this.active.get(config.name) === entry) this.active.delete(config.name)
        await connection.close()
        if (retry) this.scheduleReconnect(config.name, entry.generation)
      }
    }
  }

  private handleConnectionClosed(entry: McpActiveServer): void {
    if (!this.isCurrent(entry)) return
    // 只有已提供工具并稳定运行的连接恢复额度；短时反复断连仍共享原上限。
    if (
      entry.registered &&
      entry.connectedAt !== null &&
      this.now() - entry.connectedAt >= StableConnectionMs
    )
      this.reconnectAttempts.delete(entry.config.name)
    this.active.delete(entry.config.name)
    this.unregister(entry)
    this.scheduleReconnect(entry.config.name, entry.generation)
  }

  private now(): number {
    return this.options.now?.() ?? performance.now()
  }

  private scheduleReconnect(name: string, generation: number): void {
    if (!this.started || generation !== this.generation) return
    const attempts = this.reconnectAttempts.get(name) ?? 0
    if (attempts >= (this.options.maxReconnectAttempts ?? 3)) return
    this.reconnectAttempts.set(name, attempts + 1)
    const delay = Math.min(30_000, (this.options.reconnectDelayMs ?? 1_000) * 2 ** attempts)
    this.reconnectTimers.after(
      delay,
      () => {
        if (!this.started || generation !== this.generation) return
        const config = this.readServers().find((server) => server.name === name && server.enabled)
        if (config) void this.startServer(config, generation)
      },
      { unref: true }
    )
  }

  private unregister(entry: McpActiveServer): void {
    if (!entry.registered) return
    entry.registered = false
    try {
      this.toolRegistry.unregisterProvider(entry.providerId)
    } catch (error) {
      this.log.warn('mcp provider unregister failed', {
        providerId: entry.providerId,
        error: AppError.getMessage(error),
      })
    }
  }

  /** 卸载所有 MCP provider 并关闭连接（应用退出 / 重载时调用）。 */
  public async stop(): Promise<void> {
    if (this.stopping) return this.stopping
    this.started = false
    this.generation += 1
    this.reconnectTimers.dispose()
    this.reconnectAttempts.clear()
    const entries = [...this.active.values()]
    this.active.clear()
    entries.forEach((entry) => this.unregister(entry))
    const stopping = Promise.allSettled([
      ...entries.map(({ connection }) => connection.close()),
      ...this.pending,
    ]).then(() => undefined)
    this.stopping = stopping
    try {
      await stopping
    } finally {
      if (this.stopping === stopping) this.stopping = null
    }
  }
}
