import { resolve } from 'node:path'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'

import { asRecord, readString } from '@velaros/core/utils/unknownJsonRecord'

import type { CodeGraphLaunchSpec } from '../../storage/codegraph/CodeGraphBinaryResolver'
import { codeIntelligenceError } from '../errors'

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
    if (existing) {
      return existing
    }

    const transport = new StdioClientTransport({
      command: launch.command,
      args: [...launch.args, 'serve', '--mcp'],
      cwd: key,
      env: launch.env,
      stderr: 'pipe',
    })

    const client = new Client({ name: 'velaros-codegraph', version: '1.0.0' })
    await client.connect(transport)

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
    const result = await session.client.callTool({
      name: toolName,
      arguments: args,
    })

    const content = isArray(result.content) ? result.content : []
    const textParts: string[] = []
    for (const part of content) {
      const record = asRecord(part)
      const text = readString(record, 'text')
      if (text) {
        textParts.push(text)
      }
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
    if (!session) {
      return
    }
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
}

export const codeGraphMcpSessionRegistry = new CodeGraphMcpSessionRegistry()
