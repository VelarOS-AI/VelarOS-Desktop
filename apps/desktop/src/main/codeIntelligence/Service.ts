import { resolve } from 'node:path'

import { Log } from '@velaros-ai/core'
import {
  type CodeGraphViewRequest,
  type CodeIndexStatus,
  type CodeIntelligenceConfig,
  type CodeIntelligenceHostApi,
  type CodeProjectInput,
  type CodeProjectWarmupInput,
  type CodeSubgraph,
  DefaultCodeIntelligenceConfig,
} from '@velaros-ai/core/types'

import { codeIntelligenceError } from './errors'
import type { CodeIntelligenceProvider } from './Provider'

function codeIntelligenceLog(): ReturnType<typeof Log.tag> {
  return Log.tag('CodeIntelligenceService')
}

class CodeIntelligenceService implements CodeIntelligenceHostApi {
  private readonly log = codeIntelligenceLog()
  private readonly projects = new Map<string, CodeIntelligenceProvider>()
  /**
   * 已被 Workbench 激活（warmupProject）的项目根集合。
   *
   * 这是「聊天页不依赖任何 CodeGraph 能力，只有 Workbench 才启动服务和能力增强」
   * 边界的唯一事实来源：未在此集合中的项目，代码智能视为关闭，所有消费方
   * （共享内核、code_* 工具）回退本地能力，并且不会触发后端服务启动。
   */
  private readonly enabledProjects = new Set<string>()

  constructor(
    private readonly createProvider: () => CodeIntelligenceProvider,
    private readonly config: CodeIntelligenceConfig = DefaultCodeIntelligenceConfig,
    private readonly isProviderAvailable: () => boolean = () => true
  ) {}

  public get available(): boolean {
    return this.config.provider === 'codegraph' && this.isProviderAvailable()
  }

  public isProjectEnabled(projectRoot: string): boolean {
    return this.available && this.enabledProjects.has(resolve(projectRoot))
  }

  public getProvider(projectRoot: string): CodeIntelligenceProvider {
    const key = resolve(projectRoot)
    let provider = this.projects.get(key)
    if (!provider) {
      provider = this.createProvider()
      this.projects.set(key, provider)
    }
    return provider
  }

  public async warmupProject(input: CodeProjectWarmupInput) {
    const key = resolve(input.projectRoot)
    const result = await this.getProvider(input.projectRoot).warmupProject(input)
    // 仅在初始化成功后激活项目，避免后端不可用时让消费方误以为可用。
    if (result.initialized) {
      this.enabledProjects.add(key)
    } else {
      this.enabledProjects.delete(key)
    }
    return result
  }

  public async getStatus(input: CodeProjectInput) {
    return this.getProvider(input.projectRoot).getStatus(input)
  }

  public async restoreProjectFromExistingIndex(input: CodeProjectInput): Promise<CodeIndexStatus> {
    if (!this.available) {
      throw codeIntelligenceError('provider-unavailable', '代码智能不可用。')
    }
    const key = resolve(input.projectRoot)
    const status = await this.getProvider(input.projectRoot).getStatus(input)
    if (status.healthy) {
      this.enabledProjects.add(key)
    } else {
      this.enabledProjects.delete(key)
    }
    return status
  }

  public async syncProject(input: CodeProjectInput) {
    const key = resolve(input.projectRoot)
    const result = await this.resolveProvider(input.projectRoot).syncProject(input)
    if (result.diagnostics.initialized) {
      this.enabledProjects.add(key)
    } else {
      this.enabledProjects.delete(key)
    }
    return result
  }

  public async listSymbols(input: Parameters<CodeIntelligenceHostApi['listSymbols']>[0]) {
    try {
      return await this.getProvider(input.projectRoot).listSymbols(input)
    } catch (error) {
      this.log.warn('listSymbols fallback to empty result', {
        projectRoot: input.projectRoot,
        path: input.path,
        error,
      })
      return []
    }
  }

  public async getDefinition(input: Parameters<CodeIntelligenceHostApi['getDefinition']>[0]) {
    try {
      return await this.getProvider(input.projectRoot).getDefinition(input)
    } catch (error) {
      this.log.warn('getDefinition fallback to empty result', {
        projectRoot: input.projectRoot,
        path: input.path,
        symbol: input.symbol,
        error,
      })
      return []
    }
  }

  public async searchNodes(input: Parameters<CodeIntelligenceHostApi['searchNodes']>[0]) {
    return this.getProvider(input.projectRoot).searchNodes(input)
  }

  public async getNodesInFile(input: Parameters<CodeIntelligenceHostApi['getNodesInFile']>[0]) {
    return this.getProvider(input.projectRoot).getNodesInFile(input)
  }

  public async findRelevantContext(
    input: Parameters<CodeIntelligenceHostApi['findRelevantContext']>[0]
  ) {
    return this.getProvider(input.projectRoot).findRelevantContext(input)
  }

  public async getCodeForNode(input: Parameters<CodeIntelligenceHostApi['getCodeForNode']>[0]) {
    return this.getProvider(input.projectRoot).getCodeForNode(input)
  }

  /**
   * 文件依赖图（供 Workbench 可视化）。经 resolveProvider 门控：
   * 仅 Workbench 激活过的项目可用，聊天页无法触发。
   */
  public async getDependencyGraph(input: CodeGraphViewRequest): Promise<CodeSubgraph> {
    return this.resolveProvider(input.projectRoot).getDependencyGraph(input)
  }

  public async closeAll(): Promise<void> {
    for (const [root] of this.projects) {
      await this.projects.get(root)?.closeProject({ projectRoot: root })
    }
    this.projects.clear()
    this.enabledProjects.clear()
  }

  /**
   * 暴露完整 provider 供 tools 使用。
   *
   * 仅当项目已被 Workbench 激活时才返回 provider；否则抛 provider-unavailable，
   * 确保聊天页（从不激活项目）即使拿到 code_* 工具也无法触发后端服务。
   */
  public resolveProvider(projectRoot: string): CodeIntelligenceProvider {
    if (!this.available) {
      throw codeIntelligenceError('provider-unavailable', '代码智能不可用。')
    }
    if (!this.isProjectEnabled(projectRoot)) {
      throw codeIntelligenceError(
        'project-not-initialized',
        '代码智能仅在 Workbench 完成项目 AI 索引后可用。'
      )
    }
    return this.getProvider(projectRoot)
  }
}

export { CodeIntelligenceService }
