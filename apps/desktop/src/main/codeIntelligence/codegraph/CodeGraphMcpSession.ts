import { resolve } from 'node:path'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { ErrorCode } from '@modelcontextprotocol/sdk/types.js'
import { isArray, isEmpty, isPresent } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { asRecord, readString } from '@velaros-ai/core/utils/unknownJsonRecord'

import { codeIntelligenceError } from '../errors'

import type { CodeGraphLaunchSpec } from './CodeGraphBinaryResolver'

const CodeGraphMcpConnectTimeoutMs = 30_000
const CodeGraphMcpCallTimeoutMs = 120_000

interface CodeGraphMcpSessionEntry {
  projectRoot: string
  client: Client
  transport: StdioClientTransport
  watching: boolean
}

/**
 * 按项目根目录维护 CodeGraph MCP sidecar（`serve --mcp`）。
 */
class CodeGraphMcpSessionRegistry {
  private readonly sessions = new Map<string, CodeGraphMcpSessionEntry>()

  public async getOrCreate(
    projectRoot: string,
    launch: CodeGraphLaunchSpec
  ): Promise<CodeGraphMcpSessionEntry> {
    const key = resolve(projectRoot)
    const existing = this.sessions.get(key)
    if (existing) return existing

    const transport = new StdioClientTransport({
      command: launch.command,
      args: [...launch.args, 'serve', '--mcp'],
      cwd: key,
      env: launch.env,
      stderr: 'pipe',
    })

    const client = new Client({ name: 'velaros-codegraph', version: '1.0.0' })
    try {
      await client.connect(transport, { timeout: CodeGraphMcpConnectTimeoutMs })
    } catch (error) {
      await this.closeTransportQuietly(transport)
      throw codeIntelligenceError(
        'backend-failure',
        this.isMcpTimeoutError(error)
          ? `CodeGraph MCP 连接超时（${CodeGraphMcpConnectTimeoutMs}ms）。`
          : `CodeGraph MCP 连接失败：${AppError.getMessage(error)}`,
        error
      )
    }

    const entry: CodeGraphMcpSessionEntry = {
      projectRoot: key,
      client,
      transport,
      watching: true,
    }
    this.sessions.set(key, entry)
    return entry
  }

  public async callTool(
    projectRoot: string,
    launch: CodeGraphLaunchSpec,
    toolName: string,
    args: Record<string, unknown>
  ): Promise<{ text: string; raw: unknown }> {
    const session = await this.getOrCreate(projectRoot, launch)
    let result: Awaited<ReturnType<Client['callTool']>>
    try {
      result = await session.client.callTool(
        {
          name: toolName,
          arguments: args,
        },
        undefined,
        {
          timeout: CodeGraphMcpCallTimeoutMs,
          resetTimeoutOnProgress: true,
          onprogress: () => undefined,
        }
      )
    } catch (error) {
      if (this.isMcpTimeoutError(error)) {
        await this.closeProject(projectRoot)
        throw codeIntelligenceError(
          'backend-failure',
          `CodeGraph MCP 工具调用超时：${toolName}（${CodeGraphMcpCallTimeoutMs}ms）。`,
          error
        )
      }
      throw error
    }

    const content = isArray(result.content) ? result.content : []
    const textParts: string[] = []
    for (const part of content) {
      const record = asRecord(part)
      const text = readString(record, 'text')
      if (text) {
        textParts.push(text)
      }
    }
    const structuredContent = (result as { structuredContent?: unknown }).structuredContent
    if (isEmpty(textParts) && isPresent(structuredContent)) {
      textParts.push(JSON.stringify(structuredContent))
    }

    if (result.isError) {
      throw codeIntelligenceError(
        'backend-failure',
        textParts.join('\n').trim() || `CodeGraph MCP tool failed: ${toolName}`
      )
    }

    return {
      text: textParts.join('\n'),
      raw: result,
    }
  }

  public async closeProject(projectRoot: string): Promise<void> {
    const key = resolve(projectRoot)
    const session = this.sessions.get(key)
    if (!session) return
    this.sessions.delete(key)
    try {
      await session.client.close()
    } catch {
      // arch-guard:silent-catch-ok MCP 关闭失败时仍释放会话映射。
    }
  }

  public async closeAll(): Promise<void> {
    const roots = [...this.sessions.keys()]
    await Promise.all(roots.map((root) => this.closeProject(root)))
  }

  public isWatching(projectRoot: string): boolean {
    return this.sessions.has(resolve(projectRoot))
  }

  private isMcpTimeoutError(error: unknown): boolean {
    const record = error as { code?: unknown; name?: unknown }
    return record.code === ErrorCode.RequestTimeout ||
      record.name === 'TimeoutError' ||
      record.name === 'AbortError'
  }

  private async closeTransportQuietly(transport: StdioClientTransport): Promise<void> {
    try {
      await transport.close()
    } catch {
      // arch-guard:silent-catch-ok MCP 连接失败后的 transport 释放不覆盖原始连接错误。
    }
  }
}

export const codeGraphMcpSessionRegistry = new CodeGraphMcpSessionRegistry()
export {
  CodeGraphMcpCallTimeoutMs,
  CodeGraphMcpConnectTimeoutMs,
  CodeGraphMcpSessionRegistry,
}
