import type {
  SystemActiveProjectInference,
  SystemBackgroundTaskRecord,
  SystemDevEnvironmentSummary,
  SystemDevEnvironmentSummaryOptions,
  SystemDevRuntimeDiagnosis,
  SystemDevRuntimeDiagnosisOptions,
  SystemMetricsSnapshot,
  SystemOpenPortInfo,
  SystemProjectContextSummary,
  SystemRecentLogEntry,
  SystemRecentLogQueryOptions,
} from '@shared/types'

import type { LogStore } from '../storage/Logs'
import type { ProcessMetrics } from '../storage/process/Metrics'

import type { ProjectAnalyzer } from './Project'

/**
 * 开发环境分析器。
 *
 * 在项目分析快照的基础上叠加系统资源和最近日志，输出“当前开发现场”的摘要和诊断。
 * summarize 偏全局概览，diagnose 偏某个端口/进程/项目的定位。
 */
class DevEnvironmentAnalyzer {
  constructor(
    private readonly projectAnalyzer: ProjectAnalyzer,
    private readonly metrics: ProcessMetrics,
    private readonly logs: LogStore
  ) {}

  /**
   * 读取最近日志。
   *
   * 如果传入 projectPath，会先多取几倍候选日志，再按 cwd/projectPath 是否落在项目内过滤。
   */
  public async readRecentLogs(
    sessionId: string,
    options: SystemRecentLogQueryOptions = {}
  ): Promise<SystemRecentLogEntry[]> {
    const resolvedProjectPath = options.projectPath?.trim()
      ? this.projectAnalyzer.resolveProjectPath(sessionId, options.projectPath)
      : null
    const logs = await this.logs.readRecentLogs({
      ...options,
      projectPath: undefined,
      limit: resolvedProjectPath
        ? Math.min(Math.max((options.limit ?? 12) * 4, options.limit ?? 12), 50)
        : options.limit,
    })

    const filtered = resolvedProjectPath
      ? logs.filter(
          (entry) =>
            this.projectAnalyzer.isPathWithinProject(resolvedProjectPath, entry.cwd) ||
            this.projectAnalyzer.isPathWithinProject(resolvedProjectPath, entry.projectPath)
        )
      : logs

    return filtered.slice(0, options.limit ?? 12)
  }

  /**
   * 汇总当前开发环境。
   *
   * 并行采样资源指标和项目分析快照，然后推断活跃项目、项目上下文、相关进程、日志和风险。
   */
  public async summarizeCurrentDevEnvironment(
    sessionId: string,
    options: SystemDevEnvironmentSummaryOptions = {}
  ): Promise<SystemDevEnvironmentSummary> {
    const processLimit = Math.max(1, Math.min(options.processLimit ?? 6, 20))
    const portLimit = Math.max(1, Math.min(options.portLimit ?? 10, 30))
    const [systemMetrics, snapshot] = await Promise.all([
      this.metrics.getSystemMetrics(),
      this.projectAnalyzer.buildProjectAnalysisSnapshot(sessionId, {
        discoveryOptions: {
          ...options,
          limit: Math.min(Math.max(Math.max((options.limit ?? 12) + 1, 5) * 3, 30), 100),
        },
        commandRunLimit: 50,
        backgroundTaskLimit: 100,
        includeOpenPorts: true,
        openPortLimit: Math.min(Math.max(portLimit * 6, 60), 200),
        processQuery: {
          limit: Math.min(processLimit * 4, 20),
          includeCwd: true,
          onlyCurrentUser: true,
        },
      }),
    ])
    const activeProject = this.projectAnalyzer.createActiveProjectInference(
      (await this.projectAnalyzer.buildRecentProjectsFromSnapshot(sessionId, snapshot)).slice(
        0,
        Math.max((options.limit ?? 12) + 1, 5)
      )
    )
    const projectContext = activeProject.project
      ? await this.projectAnalyzer.buildProjectContextFromProject(
          sessionId,
          activeProject.project,
          snapshot
        )
      : null
    // 有项目上下文时优先展示项目相关任务；否则退回全局运行中后台任务。
    const runningTasks =
      projectContext && !projectContext.runningTasks.isEmpty
      ? projectContext.runningTasks
      : snapshot.backgroundTasks.filter((task) => task.status === 'running').slice(0, 10)
    const openPorts =
      projectContext && !projectContext.openPorts.isEmpty
      ? projectContext.openPorts
      : (snapshot.openPorts ?? []).slice(0, portLimit)
    const recentLogs = await this.readRecentLogs(sessionId, {
      projectPath: projectContext?.project.path,
      limit: options.logLimit ?? 8,
    })
    const relatedProcesses = this.projectAnalyzer
      .buildProcessProjectAssociationsFromSnapshot(snapshot, {
        ...options,
        limit: projectContext?.project.path ? Math.min(processLimit * 4, 20) : processLimit,
        includeUnmatched: false,
      })
      .filter((association) =>
        projectContext?.project.path
          ? association.project?.path === projectContext.project.path
          : association.project != null
      )
      .slice(0, processLimit)
    const risks = this.collectEnvironmentRisks(systemMetrics, projectContext, recentLogs)

    return {
      generatedAt: Date.now(),
      headline: this.buildEnvironmentHeadline(
        activeProject,
        projectContext,
        runningTasks,
        openPorts
      ),
      activeProject,
      projectContext,
      systemMetrics,
      relatedProcesses,
      runningTasks,
      openPorts,
      recentLogs,
      risks,
      suggestedNextStep:
        projectContext?.suggestedNextStep ?? risks[0] ?? '建议先查看当前最活跃项目的上下文摘要。',
    }
  }

  /**
   * 诊断开发运行时。
   *
   * 支持从端口、pid 或路径切入；会尽量反推出相关项目，再收集任务、端口、日志和风险。
   */
  public async diagnoseDevRuntime(
    sessionId: string,
    options: SystemDevRuntimeDiagnosisOptions = {}
  ): Promise<SystemDevRuntimeDiagnosis> {
    const targetPort = (isPresent(options.port) ? options.port : null)
    const targetPid = (isPresent(options.pid) ? options.pid : null)
    const explicitProjectPath = options.path?.trim()
      ? this.projectAnalyzer.resolveProjectPath(sessionId, options.path)
      : null

    const [systemMetrics, snapshot] = await Promise.all([
      this.metrics.getSystemMetrics(),
      this.projectAnalyzer.buildProjectAnalysisSnapshot(sessionId, {
        discoveryOptions: {
          ...options,
          limit: Math.min(Math.max(Math.max((options.limit ?? 8) + 1, 5) * 3, 30), 100),
        },
        commandRunLimit: 50,
        backgroundTaskLimit: 100,
        includeOpenPorts: true,
        openPortLimit: 120,
        processQuery: {
          limit: 24,
          ...(targetPid == null ? {} : { pid: targetPid }),
          includeCwd: true,
          onlyCurrentUser: true,
        },
      }),
    ])
    const activeProject = this.projectAnalyzer.createActiveProjectInference(
      (await this.projectAnalyzer.buildRecentProjectsFromSnapshot(sessionId, snapshot)).slice(
        0,
        Math.max((options.limit ?? 8) + 1, 5)
      )
    )
    const relatedPorts = (snapshot.openPorts ?? []).filter((entry) => {
      if (targetPid != null && entry.pid === targetPid) {
        return true
      }

      return targetPort != null ? entry.port === targetPort : false
    })

    // 解析项目优先级：显式路径 > 端口进程 cwd > 活跃项目。
    const resolvedProjectPath =
      (<T,>(value: T) => (isPresent(value) ? value : null))(explicitProjectPath ??
      relatedPorts.find((entry) => entry.cwd)?.cwd ??
      activeProject.project?.path)
    const projectContext = resolvedProjectPath
      ? await this.projectAnalyzer.buildProjectContextFromProject(
          sessionId,
          (<T,>(value: T) => (isPresent(value) ? value : null))((await this.projectAnalyzer.resolveProjectForContext(
            sessionId,
            { path: resolvedProjectPath },
            snapshot
          ))),
          snapshot
        )
      : null
    const relatedProcesses = this.projectAnalyzer
      .buildProcessProjectAssociationsFromSnapshot(snapshot, {
        ...options,
        ...(targetPid == null ? {} : { pid: targetPid }),
        limit: 8,
        includeUnmatched: true,
        onlyCurrentUser: true,
      })
      .filter((association) => {
        if (targetPid != null) {
          return association.process.pid === targetPid
        }

        if (projectContext?.project.path) {
          return association.project?.path === projectContext.project.path
        }

        if (targetPort != null) {
          return association.ports.some((port) => port.port === targetPort)
        }

        return association.project != null
      })
    const runningTasks =
      projectContext && !projectContext.runningTasks.isEmpty
      ? projectContext.runningTasks
      : snapshot.backgroundTasks.filter((task) => {
          if (targetPid != null && task.pid === targetPid) {
            return true
          }

          if (targetPort != null && task.ports.includes(targetPort)) {
            return true
          }

          return projectContext?.project.path
            ? this.projectAnalyzer.isPathWithinProject(projectContext.project.path, task.cwd)
            : false
        })
    const openPorts =
      projectContext && !projectContext.openPorts.isEmpty ? projectContext.openPorts : relatedPorts
    const recentLogs = await this.readRecentLogs(sessionId, {
      ...(projectContext?.project.path ? { projectPath: projectContext.project.path } : {}),
      limit: 8,
      onlyErrors: false,
    })
    const risks = this.collectRuntimeDiagnosisRisks(
      systemMetrics,
      projectContext,
      recentLogs,
      runningTasks,
      openPorts,
      targetPort
    )

    return {
      diagnosedAt: Date.now(),
      target: {
        projectPath: projectContext?.project.path ?? resolvedProjectPath,
        pid: targetPid,
        port: targetPort,
      },
      activeProject,
      projectContext,
      relatedProcesses,
      runningTasks,
      openPorts,
      recentLogs,
      systemMetrics,
      risks,
      suggestedNextStep:
        risks[0] ??
        projectContext?.suggestedNextStep ??
        '建议先检查相关端口、后台任务和最近失败命令。',
    }
  }

  /** 根据活跃项目、任务和端口生成一句面向 UI 的环境摘要。 */
  private buildEnvironmentHeadline(
    activeProject: SystemActiveProjectInference,
    projectContext: Nullable<SystemProjectContextSummary>,
    runningTasks: SystemBackgroundTaskRecord[],
    openPorts: SystemOpenPortInfo[]
  ): string {
    if (projectContext) {
      const branchText = projectContext.gitStatus?.branch
        ? `，分支 ${projectContext.gitStatus.branch}`
        : ''
      const portText = !openPorts.isEmpty
        ? `，监听端口 ${openPorts.map((port) => port.port).join(', ')}`
        : ''
      const taskText = !runningTasks.isEmpty ? `，有 ${runningTasks.length} 个相关后台任务` : ''

      return `当前最可能活跃项目是 ${projectContext.project.name}${branchText}${taskText}${portText}。`
    }

    if (activeProject.project) {
      return `当前最可能活跃项目是 ${activeProject.project.name}，但还没有收集到完整项目上下文。`
    }

    if (!runningTasks.isEmpty || !openPorts.isEmpty) {
      return `当前没有明确推断出活跃项目，但机器上还有 ${runningTasks.length} 个后台任务和 ${openPorts.length} 个监听端口。`
    }

    return '当前没有明显的活跃开发现场信号。'
  }

  /** 收集全局开发环境风险。 */
  private collectEnvironmentRisks(
    systemMetrics: SystemMetricsSnapshot,
    projectContext: Nullable<SystemProjectContextSummary>,
    recentLogs: SystemRecentLogEntry[]
  ): string[] {
    const risks: string[] = []

    if (systemMetrics.levels.cpu === 'high') {
      risks.push('CPU 占用偏高，可能会拖慢构建、测试或 dev server 响应。')
    }

    if (systemMetrics.levels.memory === 'high') {
      risks.push('内存压力较高，近期任务可能更容易出现卡顿或 OOM。')
    }

    if (systemMetrics.levels.disk === 'high') {
      risks.push('磁盘使用率较高，可能影响安装依赖和构建产物写入。')
    }

    if (projectContext && !projectContext.recentFailedCommandRuns.isEmpty) {
      risks.push(
        `最近有 ${projectContext.recentFailedCommandRuns.length} 条失败命令，建议先查看失败输出。`
      )
    }

    if (
      projectContext &&
      !projectContext.runningTasks.isEmpty &&
      projectContext.openPorts.isEmpty
    ) {
      risks.push('检测到项目相关后台任务仍在运行，但还没有关联到监听端口。')
    }

    if (recentLogs.some((entry) => entry.level === 'error')) {
      risks.push('最近日志里出现了错误线索，建议优先查看 read_recent_logs 结果。')
    }

    return [...new Set(risks)]
  }

  /** 在全局风险基础上增加端口/pid/运行时特有风险。 */
  private collectRuntimeDiagnosisRisks(
    systemMetrics: SystemMetricsSnapshot,
    projectContext: Nullable<SystemProjectContextSummary>,
    recentLogs: SystemRecentLogEntry[],
    runningTasks: SystemBackgroundTaskRecord[],
    openPorts: SystemOpenPortInfo[],
    targetPort: Nullable<number>
  ): string[] {
    const risks = this.collectEnvironmentRisks(systemMetrics, projectContext, recentLogs)

    if (targetPort != null && !openPorts.some((port) => port.port === targetPort)) {
      risks.push(`目标端口 ${targetPort} 当前没有处于监听状态。`)
    }

    if (!runningTasks.isEmpty && openPorts.isEmpty) {
      risks.push('发现了相关后台任务，但还没有匹配到监听端口。')
    }

    if (projectContext && !projectContext.recentFailedCommandRuns.isEmpty) {
      risks.push('最近有失败命令，优先查看最近一次 stderr 或日志摘要。')
    }

    return [...new Set(risks)]
  }
}

export { DevEnvironmentAnalyzer, DevEnvironmentAnalyzer as SystemDevEnvironmentAnalyzer }
