import { AppError } from '@velaros-ai/core/error'
import { ProjectCodeQuerySchema, ProjectToolNames } from '@velaros-ai/project'
import type { ProjectToolContext } from '@velaros-ai/project/agent'
import { z } from 'zod'

import { desktopProjectCodeQuery } from '../../../project/main/code/ProjectCodeQuery'

import type { ClaudeAgentSdkModule } from './ClaudeAgentSdkPlugin'

const ProjectCodeToolWireName = 'project_query_code'
const ProjectCodeToolDescription =
  'Search project symbols through the shared VelarOS project code index. Use native file tools for ordinary text search and editing.'
const ProjectCodeSearchShape = {
  query: z.string().min(1).describe('Symbol name or structural search query.'),
  kind: z.string().min(1).optional().describe('Optional symbol kind filter.'),
  limit: z.number().int().min(1).max(100).optional().describe('Maximum number of results.'),
}

/**
 * Desktop 给外部引擎的宿主扩展工具。
 *
 * 两家引擎共用这一个执行器；只补它们没有的项目结构查询，不重复注入读文件、编辑、
 * 命令或网络工具。对外展示恒用 Platform 的 `project:query-code` 稳定身份；wire alias
 * 只是适配 provider 对 function name 的限制。
 */
class DesktopAgentExtensionTools {
  public readonly identity = ProjectToolNames.queryCode
  public readonly wireName = ProjectCodeToolWireName

  public codexSpecs(): ReadonlyArray<Record<string, unknown>> {
    return [
      {
        type: 'function',
        name: this.wireName,
        description: ProjectCodeToolDescription,
        deferLoading: true,
        inputSchema: {
          type: 'object',
          additionalProperties: false,
          required: ['query'],
          properties: {
            query: { type: 'string', minLength: 1 },
            kind: { type: 'string', minLength: 1 },
            limit: { type: 'integer', minimum: 1, maximum: 100 },
          },
        },
      },
    ]
  }

  public claudeServer(
    projectRoot: string,
    sdk: ClaudeAgentSdkModule
  ): ReturnType<ClaudeAgentSdkModule['createSdkMcpServer']> {
    return sdk.createSdkMcpServer({
      name: 'velaros-desktop',
      version: '1.0.0',
      instructions: 'Read-only project structure tools contributed by VelarOS Desktop.',
      tools: [
        sdk.tool(
          this.wireName,
          ProjectCodeToolDescription,
          ProjectCodeSearchShape,
          async (input) => ({
            content: [
              {
                type: 'text',
                text: JSON.stringify(await this.execute(projectRoot, this.wireName, input)),
              },
            ],
          }),
          { searchHint: 'project symbols code graph dependencies', alwaysLoad: false }
        ),
      ],
    })
  }

  public async execute(projectRoot: string, toolName: string, value: unknown): Promise<unknown> {
    if (!this.matches(toolName))
      throw new AppError('NOT_FOUND', `未知的 Desktop 扩展工具：${toolName}`, undefined, {
        toolName,
      })
    const input = z.object(ProjectCodeSearchShape).parse(value)
    const query = ProjectCodeQuerySchema.parse({
      action: 'search_symbols',
      query: input.query,
      kind: input.kind,
      limit: input.limit ?? 30,
    })
    if (query.action !== 'search_symbols')
      throw new AppError('INVARIANT', '不支持的项目代码查询类型。', undefined, {
        action: query.action,
      })
    // 这个入口只暴露 search_symbols，其实现只读 getRootPath。其余 Project 上下文属于
    // 编辑/命令工具，外部引擎已有原生工具，因此不在这里复制或伪造。
    const context = {
      abortSignal: new AbortController().signal,
      project: { getRootPath: () => projectRoot },
    } as ProjectToolContext
    return desktopProjectCodeQuery(query, context)
  }

  public matches(toolName: string): boolean {
    return toolName === this.wireName || toolName.endsWith(`__${this.wireName}`)
  }
}

const desktopAgentExtensionTools = new DesktopAgentExtensionTools()

export { desktopAgentExtensionTools, ProjectCodeToolWireName }
