import { AppError } from '@velaros-ai/core/error'

import type { ClaudeAgentSdkModule } from './ClaudeAgentSdkPlugin'

/**
 * Desktop 给外部引擎的宿主扩展工具。
 *
 * 两家引擎共用这一个入口，只补它们没有的能力，不重复注入读文件、编辑、命令或网络工具。
 * 原来的项目符号查询基于旧 project 代码索引，已随旧包断开；接到当前 Platform 的项目能力后
 * 在这里恢复。现在不提供任何工具。
 */
class DesktopAgentExtensionTools {
  /** 扩展工具在执行记录里展示的稳定身份。 */
  public readonly identity = 'project:code'
  private readonly tools: ReadonlySet<string> = new Set()

  public codexSpecs(): ReadonlyArray<Record<string, unknown>> {
    return [...this.tools].map((name) => ({ type: 'function', name }))
  }

  public claudeServer(
    _projectRoot: string,
    sdk: ClaudeAgentSdkModule
  ): ReturnType<ClaudeAgentSdkModule['createSdkMcpServer']> {
    return sdk.createSdkMcpServer({
      name: 'velaros-desktop',
      version: '1.0.0',
      instructions: 'Tools contributed by VelarOS Desktop.',
      tools: [],
    })
  }

  public async execute(_projectRoot: string, toolName: string, _value: unknown): Promise<unknown> {
    throw new AppError('NOT_FOUND', `未知的 Desktop 扩展工具：${toolName}`, undefined, {
      toolName,
    })
  }

  public matches(toolName: string): boolean {
    return [...this.tools].some((name) => toolName === name || toolName.endsWith(`__${name}`))
  }
}

const desktopAgentExtensionTools = new DesktopAgentExtensionTools()

export { desktopAgentExtensionTools }
