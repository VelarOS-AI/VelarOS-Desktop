import { AppError } from '@shared/error'
import type {
  SystemDevEnvironmentSummary,
  SystemToolPromptHint,
  WorkspaceProjectScript,
} from '@shared/types'
import type { AgentRoleResolution } from '../AgentRoleEngine'
import type { ToolContext } from '../../tools/ToolTypes'

const DEV_ENVIRONMENT_CACHE_TTL_MS = 15_000

interface DevEnvironmentPromptState {
  devEnvironmentContext: string | null
  projectExecutionWorkflow: string | null
}

interface CachedDevEnvironmentPromptState {
  expiresAt: number
  state: DevEnvironmentPromptState
}

class AgentDevEnvironmentPromptHelper {
  private readonly log = Log.tag('AgentDevEnvironmentPromptHelper')
  private readonly devEnvironmentPromptStateCache = new Map<
    string,
    CachedDevEnvironmentPromptState
  >()

  async getDevEnvironmentContext(
    toolContext: ToolContext,
    roleResolution: AgentRoleResolution,
    activeWorkspaceRoot: string | null
  ): Promise<string | null> {
    return (
      await this.getDevEnvironmentPromptState(toolContext, roleResolution, activeWorkspaceRoot)
    ).devEnvironmentContext
  }

  async getDevEnvironmentPromptState(
    toolContext: ToolContext,
    roleResolution: AgentRoleResolution,
    activeWorkspaceRoot: string | null
  ): Promise<DevEnvironmentPromptState> {
    const cacheKey = `${toolContext.sessionId}::${roleResolution.id}::${activeWorkspaceRoot ?? 'none'}`
    const cached = this.devEnvironmentPromptStateCache.get(cacheKey)

    if (cached && cached.expiresAt > Date.now()) {
      return cached.state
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
      const state = {
        devEnvironmentContext: this.formatDevEnvironmentContext(summary),
        projectExecutionWorkflow: this.formatProjectExecutionWorkflow(summary, roleResolution),
      }

      this.devEnvironmentPromptStateCache.set(cacheKey, {
        expiresAt: Date.now() + DEV_ENVIRONMENT_CACHE_TTL_MS,
        state,
      })

      return state
    } catch (error) {
      this.log.debug('dev environment summary unavailable', {
        sessionId: toolContext.sessionId,
        roleId: roleResolution.id,
        activeWorkspaceRoot,
        error: AppError.getMessage(error),
      })

      const state = {
        devEnvironmentContext: null,
        projectExecutionWorkflow: null,
      }

      this.devEnvironmentPromptStateCache.set(cacheKey, {
        expiresAt: Date.now() + DEV_ENVIRONMENT_CACHE_TTL_MS,
        state,
      })

      return state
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

  private formatProjectExecutionWorkflow(
    summary: SystemDevEnvironmentSummary,
    roleResolution: AgentRoleResolution
  ): string | null {
    const projectContext = summary.projectContext
    const project = projectContext?.project ?? summary.activeProject.project

    if (!project) {
      return null
    }

    const verificationScripts = this.selectVerificationScripts(project.scripts)
    const lines: string[] = ['当前项目执行流程：', `- 项目：${project.name}（${project.path}）`]

    if (project.projectKinds.length || project.packageManager !== 'unknown') {
      lines.push(
        `- 技术栈线索：${[
          project.projectKinds.length ? project.projectKinds.join(', ') : null,
          project.packageManager !== 'unknown' ? `${project.packageManager} scripts` : null,
        ]
          .filter(Boolean)
          .join('；')}`
      )
    }

    if (projectContext?.gitStatus) {
      const dirtyText = projectContext.gitStatus.isClean
        ? '当前 Git 工作区干净'
        : `当前有 ${projectContext.gitStatus.changedFiles} 个改动文件`
      lines.push(
        `- 分支与改动：${projectContext.gitStatus.branch ?? '未知分支'}，${dirtyText}；编辑前先检查 diff。`
      )
    }

    if (projectContext?.recentFailedCommandRuns.length) {
      const latestFailedRun = projectContext.recentFailedCommandRuns[0]
      lines.push(
        `- 最近失败优先级最高：先查看 \`${latestFailedRun.command}\` 的输出，再决定是否修复或重跑。`
      )
    }

    if (projectContext?.runningTasks.length) {
      lines.push(
        `- 已有后台任务：${projectContext.runningTasks
          .slice(0, 2)
          .map((task) => `${task.command.truncate(48)} (#${task.pid})`)
          .join(' | ')}；需要运行态验证时先复用现有服务。`
      )
    }

    if (projectContext?.openPorts.length) {
      lines.push(
        `- 已监听端口：${projectContext.openPorts
          .slice(0, 5)
          .map((port) => String(port.port))
          .join(', ')}；网页或 API 验证优先检查这些端口。`
      )
    }

    if (verificationScripts.length) {
      lines.push(
        `- 推荐验证入口：${verificationScripts
          .map((script) => `${script.name}: ${script.command}`)
          .join(' | ')}`
      )
    } else if (project.scripts.length) {
      lines.push(
        `- 可用脚本线索：${project.scripts
          .slice(0, 4)
          .map((script) => `${script.name}: ${script.command}`)
          .join(' | ')}；改动前先判断最小验证命令。`
      )
    }

    if (roleResolution.workflowType === 'coding-task') {
      lines.push(
        '- 代码修改路线：先用项目结构和当前任务定位文件，再按现有测试/脚本习惯验证；不要把无关重构混入本轮。'
      )
    } else if (roleResolution.workflowType === 'architecture-task') {
      lines.push(
        '- 架构任务路线：先读入口文档、模块边界和当前 diff，再输出可执行拆解；需要改代码时再进入代码闭环。'
      )
    }

    if (summary.suggestedNextStep) {
      lines.push(`- 当前建议下一步：${summary.suggestedNextStep}`)
    }

    return lines.join('\n')
  }

  private selectVerificationScripts(
    scripts: WorkspaceProjectScript[] = []
  ): WorkspaceProjectScript[] {
    const preferredNames = ['check', 'test', 'typecheck', 'lint', 'build', 'verify', 'ci']
    const scoreScript = (name: string): number => {
      const normalized = name.toLowerCase()
      const exactIndex = preferredNames.indexOf(normalized)
      if (exactIndex >= 0) {
        return exactIndex
      }

      const partialIndex = preferredNames.findIndex((candidate) => normalized.includes(candidate))
      return partialIndex >= 0 ? partialIndex + preferredNames.length : Number.MAX_SAFE_INTEGER
    }

    return scripts
      .map((script) => ({
        script,
        score: scoreScript(script.name),
      }))
      .filter((entry) => entry.score < Number.MAX_SAFE_INTEGER)
      .sort(
        (left, right) =>
          left.score - right.score || left.script.name.localeCompare(right.script.name)
      )
      .slice(0, 4)
      .map((entry) => entry.script)
  }
}

export { AgentDevEnvironmentPromptHelper }
export type { DevEnvironmentPromptState }
