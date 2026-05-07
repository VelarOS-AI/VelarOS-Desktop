import { AppError } from '@shared/error'
import type { SystemDevEnvironmentSummary, SystemToolPromptHint } from '@shared/types'
import type { AgentRoleResolution } from '../AgentRoleEngine'
import type { ToolContext } from '../../tools/ToolTypes'

const DEV_ENVIRONMENT_CACHE_TTL_MS = 15_000

interface CachedDevEnvironmentContext {
  expiresAt: number
  context: string | null
}

class AgentDevEnvironmentPromptHelper {
  private readonly log = Log.tag('AgentDevEnvironmentPromptHelper')
  private readonly devEnvironmentContextCache = new Map<string, CachedDevEnvironmentContext>()

  async getDevEnvironmentContext(
    toolContext: ToolContext,
    roleResolution: AgentRoleResolution,
    activeWorkspaceRoot: string | null
  ): Promise<string | null> {
    const cacheKey = `${toolContext.sessionId}::${roleResolution.id}::${activeWorkspaceRoot ?? 'none'}`
    const cached = this.devEnvironmentContextCache.get(cacheKey)

    if (cached && cached.expiresAt > Date.now()) {
      return cached.context
    }

    try {
      const summary = await toolContext.system.summarizeCurrentDevEnvironment({
        rootPaths: activeWorkspaceRoot ? [activeWorkspaceRoot] : undefined,
        maxDepth: activeWorkspaceRoot ? 3 : undefined,
        limit: 12,
        logLimit: 3,
        processLimit: 3,
        portLimit: 8,
      })
      const context = this.formatDevEnvironmentContext(summary)

      this.devEnvironmentContextCache.set(cacheKey, {
        expiresAt: Date.now() + DEV_ENVIRONMENT_CACHE_TTL_MS,
        context,
      })

      return context
    } catch (error) {
      this.log.debug('dev environment summary unavailable', {
        sessionId: toolContext.sessionId,
        roleId: roleResolution.id,
        activeWorkspaceRoot,
        error: AppError.getMessage(error),
      })

      this.devEnvironmentContextCache.set(cacheKey, {
        expiresAt: Date.now() + DEV_ENVIRONMENT_CACHE_TTL_MS,
        context: null,
      })

      return null
    }
  }

  async getSystemToolPromptHints(toolContext: ToolContext): Promise<SystemToolPromptHint[]> {
    try {
      return await toolContext.system.getSystemToolPromptHints()
    } catch (error) {
      this.log.debug('system tool prompt hints unavailable', {
        sessionId: toolContext.sessionId,
        error: AppError.getMessage(error),
      })
      return []
    }
  }

  private formatDevEnvironmentContext(summary: SystemDevEnvironmentSummary): string | null {
    const lines: string[] = ['当前开发环境判断：', `- 现场摘要：${summary.headline}`]
    const activeProject = summary.activeProject.project
    const projectContext = summary.projectContext

    if (activeProject) {
      lines.push(
        `- 活跃项目候选：${activeProject.name}（置信度 ${Math.round(summary.activeProject.confidence * 100)}%）`
      )
    }

    if (projectContext?.gitStatus) {
      const branch = projectContext.gitStatus.branch ?? '未知'
      const dirtyText = projectContext.gitStatus.isClean
        ? '工作区干净'
        : `有 ${projectContext.gitStatus.changedFiles} 个改动文件`
      lines.push(`- Git：${branch}，${dirtyText}`)
    }

    if (projectContext?.runningTasks.length) {
      lines.push(
        `- 后台任务：${projectContext.runningTasks
          .slice(0, 2)
          .map((task) => `${task.command.truncate(48)} (#${task.pid})`)
          .join(' | ')}`
      )
    }

    if (projectContext?.openPorts.length) {
      lines.push(
        `- 监听端口：${projectContext.openPorts
          .slice(0, 5)
          .map((port) => String(port.port))
          .join(', ')}`
      )
    }

    if (summary.relatedProcesses.length) {
      lines.push(
        `- 相关进程：${summary.relatedProcesses
          .slice(0, 2)
          .map((association) => `${association.process.name}#${association.process.pid}`)
          .join(' | ')}`
      )
    }

    if (summary.risks.length) {
      lines.push(`- 风险：${summary.risks.slice(0, 2).join('；')}`.truncate(220))
    }

    if (summary.recentLogs.length) {
      lines.push(
        `- 最近日志：${summary.recentLogs
          .slice(0, 2)
          .map((entry) => `${entry.summary} -> ${entry.excerpt.replace(/\s+/g, ' ').truncate(72)}`)
          .join(' | ')}`
      )
    }

    if (summary.suggestedNextStep) {
      lines.push(`- 使用建议：${summary.suggestedNextStep}`)
    }

    lines.push('- 使用原则：把这份判断当作先验线索；若用户消息或实时工具结果冲突，以后者为准。')

    const content = lines.join('\n').trim()
    return content || null
  }
}

export { AgentDevEnvironmentPromptHelper }
