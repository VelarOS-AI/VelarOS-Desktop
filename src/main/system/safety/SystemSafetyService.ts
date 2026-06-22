import { randomUUID } from 'node:crypto'

import { AppError } from '@velaros/core/error'
import type {
  SystemSafetyAlertAction,
  SystemSafetyAlertActionRequest,
  SystemSafetyAlertActionResult,
  SystemSafetyAlertEvent,
  SystemSafetyAnalysisSnapshot,
  SystemSafetyChatMessageRequest,
  SystemSafetyChatMessageResult,
  SystemSafetyChatTurn,
  SystemSafetyConfig,
  SystemSafetyEmergencyStopRequest,
  SystemSafetyEmergencyStopResult,
  SystemSafetyEvaluationRequest,
  SystemSafetyEvaluationResult,
  SystemSafetyLevel,
  SystemSafetyLogRecord,
  SystemSafetyReport,
  SystemSafetyReportOption,
  SystemSafetyTelemetrySnapshot,
} from '@velaros/core/types'

import { SystemSafetyJsonlLogStore } from '../../storage/system/SystemSafetyLogStore'

type SystemSafetyAlertListener = (alert: SystemSafetyAlertEvent) => void

interface SystemSafetyReportGenerationInput {
  request: SystemSafetyEvaluationRequest
  telemetry: SystemSafetyTelemetrySnapshot
  analysis: SystemSafetyAnalysisSnapshot
}

interface SystemSafetyChatReplyGenerationInput {
  alert: SystemSafetyAlertEvent
  message: string
  history: SystemSafetyChatTurn[]
}

interface SystemSafetySessionController {
  abortSourceSession?: (sessionId: string, reason?: string) => boolean
  terminateSessionBackgroundTasks?: (
    sessionId: string
  ) => Promise<{ terminatedCount?: number } | undefined>
}

interface SystemSafetyServiceOptions {
  getConfig: () => SystemSafetyConfig
  collectTelemetry: () => Promise<SystemSafetyTelemetrySnapshot>
  generateReport?: (input: SystemSafetyReportGenerationInput) => Promise<SystemSafetyReport>
  generateChatReply?: (input: SystemSafetyChatReplyGenerationInput) => Promise<string>
  appendLog?: (record: SystemSafetyLogRecord) => Promise<void>
  emitAlert?: (alert: SystemSafetyAlertEvent) => void
  now?: () => number
}

class SystemSafetyService {
  private readonly alertListeners = new Set<SystemSafetyAlertListener>()
  private readonly appendLog: (record: SystemSafetyLogRecord) => Promise<void>
  private readonly recentAlerts = new Map<string, SystemSafetyAlertEvent>()
  private sessionController: SystemSafetySessionController = {}

  constructor(private readonly options: SystemSafetyServiceOptions) {
    const logStore = new SystemSafetyJsonlLogStore()
    this.appendLog = options.appendLog ?? ((record) => logStore.append(record))
  }

  public setSessionController(controller: SystemSafetySessionController): void {
    this.sessionController = controller
  }

  public subscribeAlerts(listener: SystemSafetyAlertListener): () => void {
    this.alertListeners.add(listener)
    return () => {
      this.alertListeners.delete(listener)
    }
  }

  public async evaluateSessionSafety(
    request: SystemSafetyEvaluationRequest
  ): Promise<SystemSafetyEvaluationResult> {
    const config = this.options.getConfig()
    if (!config.enabled) return { level: 'normal', alert: null, analysis: null }

    const telemetry = await this.options.collectTelemetry()
    const analysis = this.analyzeTelemetry(config, telemetry)
    const report = await this.createSafetyReport(config, request, telemetry, analysis)
    await this.appendLog(this.createDiagnosisLog(request, telemetry, analysis, report))

    if (config.mode !== 'protective' || analysis.level === 'normal')
      return { level: analysis.level, alert: null, analysis }

    const alert = this.createAlert(request.sessionId, telemetry, analysis, report)
    this.emitAlert(alert)
    return { level: analysis.level, alert, analysis }
  }

  public async requestEmergencyStop(
    request: SystemSafetyEmergencyStopRequest
  ): Promise<SystemSafetyEmergencyStopResult> {
    await this.appendLog({
      id: randomUUID(),
      kind: 'action',
      sessionId: request.sessionId,
      createdAt: this.now(),
      trigger: 'tool-emergency-stop',
      source: 'tool',
      actionId: 'emergency-stop-session',
      reason: request.reason,
      result: this.toOptionalLogResult(request.observedRisk),
    })

    this.sessionController.abortSourceSession?.(request.sessionId, request.reason)

    return {
      stopped: true,
      sessionId: request.sessionId,
      reason: request.reason,
    }
  }

  public async applyAlertAction(
    request: SystemSafetyAlertActionRequest
  ): Promise<SystemSafetyAlertActionResult> {
    let sessionAborted = false
    let backgroundTasksTerminated = 0

    if (request.actionId === 'stop-session') {
      sessionAborted = !!this.sessionController.abortSourceSession?.(
        request.sessionId,
        'System safety governor requested session stop.'
      )
    }

    if (request.actionId === 'stop-session-background-tasks') {
      const result = await this.sessionController.terminateSessionBackgroundTasks?.(
        request.sessionId
      )
      backgroundTasksTerminated = result?.terminatedCount ?? 0
    }

    const customUserCommand = request.actionId === 'custom-user-command'
      ? request.userInput?.trim()
      : undefined

    await this.appendLog({
      id: randomUUID(),
      kind: 'action',
      sessionId: request.sessionId,
      createdAt: this.now(),
      trigger: 'manual',
      source: 'user',
      actionId: request.actionId,
      reason: customUserCommand
        ? `safety-alert:${request.alertId}; user-command:${customUserCommand}`
        : `safety-alert:${request.alertId}`,
      result:
        request.actionId === 'stop-session'
          ? sessionAborted
            ? 'session-aborted'
            : 'session-not-running'
          : request.actionId === 'stop-session-background-tasks'
            ? `terminated:${backgroundTasksTerminated}`
            : request.actionId === 'custom-user-command'
              ? 'custom-user-command-recorded'
            : 'kept-running',
    })

    return {
      accepted: true,
      actionId: request.actionId,
      sessionAborted,
      backgroundTasksTerminated,
      message: this.formatActionResultMessage(request.actionId, {
        sessionAborted,
        backgroundTasksTerminated,
      }),
    }
  }

  public async sendSafetyChatMessage(
    request: SystemSafetyChatMessageRequest
  ): Promise<SystemSafetyChatMessageResult> {
    const message = request.message.trim()
    if (!message) throw new AppError('VALIDATION', '安全对话输入不能为空。')

    const alert = this.recentAlerts.get(request.alertId)
    if (!alert || alert.sessionId !== request.sessionId) {
      throw new AppError('NOT_FOUND', '找不到对应的安全防护报告。', undefined, {
        alertId: request.alertId,
        sessionId: request.sessionId,
      })
    }

    const history = this.normalizeChatHistory(request.history)
    const userTurn: SystemSafetyChatTurn = {
      role: 'user',
      content: message,
      createdAt: this.now(),
    }
    const replyContent = await this.createSafetyChatReply(alert, message, history)
    const reply: SystemSafetyChatTurn = {
      role: 'assistant',
      content: replyContent,
      createdAt: this.now(),
    }

    return {
      reply,
      history: [...history, userTurn, reply],
    }
  }

  private analyzeTelemetry(
    config: SystemSafetyConfig,
    telemetry: SystemSafetyTelemetrySnapshot
  ): SystemSafetyAnalysisSnapshot {
    const metrics = telemetry.metrics
    const loadPercent = (metrics.loadAverage.oneMinute / Math.max(metrics.cpuCoreCount, 1)) * 100
    const criticalReasons: string[] = []
    const watchReasons: string[] = []

    this.collectThresholdReason(
      'cpu',
      metrics.cpuUsagePercent,
      config.cpuUsageWarnPercent,
      config.cpuUsageCriticalPercent,
      watchReasons,
      criticalReasons
    )
    this.collectThresholdReason(
      'memory',
      metrics.memoryUsagePercent,
      config.memoryUsageWarnPercent,
      config.memoryUsageCriticalPercent,
      watchReasons,
      criticalReasons
    )
    this.collectThresholdReason(
      'swap',
      metrics.swapUsagePercent,
      config.swapUsageWarnPercent,
      config.swapUsageCriticalPercent,
      watchReasons,
      criticalReasons
    )
    this.collectThresholdReason(
      'load',
      loadPercent,
      config.loadWarnPercent,
      config.loadCriticalPercent,
      watchReasons,
      criticalReasons
    )
    this.collectThresholdReason(
      'velaros-memory',
      telemetry.velarosProcess.memoryBytes,
      config.velarosProcessMemoryWarnBytes,
      config.velarosProcessMemoryCriticalBytes,
      watchReasons,
      criticalReasons
    )

    const level: SystemSafetyLevel = !criticalReasons.isEmpty
      ? 'critical'
      : !watchReasons.isEmpty
        ? 'watch'
        : 'normal'
    const reasons = !criticalReasons.isEmpty ? criticalReasons : watchReasons
    const summary = !reasons.isEmpty
      ? `Detected elevated system pressure: ${reasons.join(', ')}.`
      : 'System pressure is within configured safety thresholds.'

    return {
      mode: config.mode,
      level,
      summary,
      reasons,
      recommendedActions:
        level === 'critical'
          ? ['stop-session', 'stop-session-background-tasks', 'keep-running']
          : ['keep-running'],
    }
  }

  private collectThresholdReason(
    label: string,
    value: Nullable<number>,
    warn: number,
    critical: number,
    watchReasons: string[],
    criticalReasons: string[]
  ): void {
    if (!isPresent(value) || !Number.isFinite(value)) return

    const formatted =
      label.includes('memory') && value > 1024 * 1024 * 1024
        ? `${label}=${Math.round(value / 1024 / 1024 / 1024)}GiB`
        : `${label}=${Math.round(value)}%`

    if (value >= critical) {
      criticalReasons.push(formatted)
      return
    }

    if (value >= warn) {
      watchReasons.push(formatted)
    }
  }

  private createDiagnosisLog(
    request: SystemSafetyEvaluationRequest,
    telemetry: SystemSafetyTelemetrySnapshot,
    analysis: SystemSafetyAnalysisSnapshot,
    report: SystemSafetyReport
  ): SystemSafetyLogRecord {
    return {
      id: randomUUID(),
      kind: 'diagnosis',
      sessionId: request.sessionId,
      createdAt: this.now(),
      trigger: request.trigger,
      source: 'governor',
      telemetry,
      analysis,
      report,
    }
  }

  private createAlert(
    sessionId: string,
    telemetry: SystemSafetyTelemetrySnapshot,
    analysis: SystemSafetyAnalysisSnapshot,
    report: SystemSafetyReport
  ): SystemSafetyAlertEvent {
    return {
      id: randomUUID(),
      sessionId,
      level: analysis.level,
      title: report.title || (analysis.level === 'critical' ? '电脑安全防护：高负载风险' : '电脑安全防护'),
      message: report.summary || analysis.summary,
      createdAt: this.now(),
      persistent: true,
      autoClose: false,
      actions: this.createAlertActions(report),
      telemetry,
      analysis,
      report,
    }
  }

  private createAlertActions(report: SystemSafetyReport): SystemSafetyAlertAction[] {
    const allActions: Record<SystemSafetyAlertAction['id'], SystemSafetyAlertAction> = {
      'stop-session': {
        id: 'stop-session',
        label: '终止本次 session',
        description: '立即 abort 当前模型执行。',
        tone: 'danger',
        command: 'abort-session',
      },
      'stop-session-background-tasks': {
        id: 'stop-session-background-tasks',
        label: '停止后台任务',
        description: '终止当前 session 名下后台任务。',
        tone: 'danger',
        command: 'terminate-background-tasks',
      },
      'keep-running': {
        id: 'keep-running',
        label: '继续运行',
        description: '记录用户决策，当前执行保持继续。',
        tone: 'default',
        command: 'continue-monitoring',
      },
      'custom-user-command': {
        id: 'custom-user-command',
        label: '提交自定义处理',
        description: '记录用户输入的安全处理指令，不执行任意 shell。',
        tone: 'default',
        command: 'custom-user-command',
      },
    }

    const reportActions = report.options
      .map((option) => this.createAlertActionFromReportOption(option, allActions))
      .filter(isPresent)
    const hasCustomCommand = reportActions.some((action) => action.id === 'custom-user-command')
    const nextActions = hasCustomCommand
      ? reportActions
      : [...reportActions, allActions['custom-user-command']]

    return nextActions.isEmpty ? Object.values(allActions) : nextActions
  }

  private emitAlert(alert: SystemSafetyAlertEvent): void {
    this.recentAlerts.set(alert.id, alert)
    this.options.emitAlert?.(alert)
    for (const listener of [...this.alertListeners]) {
      listener(alert)
    }
  }

  private formatActionResultMessage(
    actionId: SystemSafetyAlertActionRequest['actionId'],
    result: { sessionAborted: boolean; backgroundTasksTerminated: number }
  ): string {
    switch (actionId) {
      case 'stop-session':
        return result.sessionAborted ? '已终止当前 session。' : '当前 session 已不在运行。'
      case 'stop-session-background-tasks':
        return `已终止 ${result.backgroundTasksTerminated} 个后台任务。`
      case 'custom-user-command':
        return '已记录自定义安全处理指令。'
      case 'keep-running':
        return '已记录继续运行决策。'
      default:
        return '已记录安全决策。'
    }
  }

  private now(): number {
    return this.options.now?.() ?? Date.now()
  }

  private async createSafetyChatReply(
    alert: SystemSafetyAlertEvent,
    message: string,
    history: SystemSafetyChatTurn[]
  ): Promise<string> {
    if (!this.options.generateChatReply) return this.createFallbackSafetyChatReply(alert)

    try {
      const reply = await this.options.generateChatReply({ alert, message, history })
      return reply.trim() || this.createFallbackSafetyChatReply(alert)
    } catch (error) {
      Log.tag('SystemSafetyService').warn('system safety chat reply failed; using fallback', {
        error: AppError.getMessage(error),
      })
      return this.createFallbackSafetyChatReply(alert)
    }
  }

  private normalizeChatHistory(history: LooseOptional<SystemSafetyChatTurn[]>): SystemSafetyChatTurn[] {
    return (history ?? [])
      .filter((turn) => turn.role === 'user' || turn.role === 'assistant')
      .map((turn) => ({
        role: turn.role,
        content: turn.content.trim(),
        createdAt: turn.createdAt,
      }))
      .filter((turn) => !turn.content.isBlank)
      .slice(-12)
  }

  private createFallbackSafetyChatReply(alert: SystemSafetyAlertEvent): string {
    const stopHint =
      alert.level === 'critical'
        ? '当前已经达到 critical，建议优先停止后台任务或终止本次 session。'
        : '当前处于 watch，建议先继续观察并减少后台任务。'
    return `${stopHint} 我不会直接执行系统动作；如果你决定处理，请点击下方受控按钮。`
  }

  private async createSafetyReport(
    config: SystemSafetyConfig,
    request: SystemSafetyEvaluationRequest,
    telemetry: SystemSafetyTelemetrySnapshot,
    analysis: SystemSafetyAnalysisSnapshot
  ): Promise<SystemSafetyReport> {
    if (config.modelDiagnosisEnabled && analysis.level !== 'normal' && this.options.generateReport) {
      try {
        return this.normalizeReport(
          await this.options.generateReport({ request, telemetry, analysis }),
          analysis,
          telemetry,
          'model'
        )
      } catch (error) {
        Log.tag('SystemSafetyService').warn('system safety model report failed; using fallback', {
          error: AppError.getMessage(error),
        })
      }
    }

    return this.createFallbackReport(analysis, telemetry)
  }

  private normalizeReport(
    report: SystemSafetyReport,
    analysis: SystemSafetyAnalysisSnapshot,
    telemetry: SystemSafetyTelemetrySnapshot,
    generatedBy: SystemSafetyReport['generatedBy']
  ): SystemSafetyReport {
    const fallback = this.createFallbackReport(analysis, telemetry)
    const sections = report.sections
      .filter((section) => section.title.trim() && section.body.trim())
      .slice(0, 4)
      .map((section) => ({
        title: section.title.trim(),
        body: section.body.trim(),
        tone:
          section.tone === 'danger' || section.tone === 'warning' || section.tone === 'neutral'
            ? section.tone
            : 'neutral',
      }))
    const options = this.normalizeReportOptions(report.options)

    return {
      title: report.title.trim() || fallback.title,
      summary: report.summary.trim() || fallback.summary,
      severity:
        report.severity === 'critical' || report.severity === 'watch' || report.severity === 'normal'
          ? report.severity
          : analysis.level,
      generatedBy,
      sections: sections.isEmpty ? fallback.sections : sections,
      evidence: report.evidence
        .map((item) => item.trim())
        .filter((item) => !item.isBlank)
        .slice(0, 6),
      options: options.isEmpty ? fallback.options : options,
    }
  }

  private normalizeReportOptions(options: SystemSafetyReportOption[]): SystemSafetyReportOption[] {
    const allowedCommands = new Set<SystemSafetyReportOption['command']>([
      'abort-session',
      'terminate-background-tasks',
      'continue-monitoring',
      'custom-user-command',
    ])
    const allowedActionIds = new Set<SystemSafetyReportOption['actionId']>([
      'stop-session',
      'stop-session-background-tasks',
      'keep-running',
      'custom-user-command',
    ])

    return options
      .filter((option) => allowedActionIds.has(option.actionId) && allowedCommands.has(option.command))
      .map((option) => ({
        actionId: option.actionId,
        label: option.label.trim() || option.actionId,
        description: option.description.trim(),
        command: option.command,
      }))
      .slice(0, 4)
  }

  private createFallbackReport(
    analysis: SystemSafetyAnalysisSnapshot,
    telemetry: SystemSafetyTelemetrySnapshot
  ): SystemSafetyReport {
    return {
      title: analysis.level === 'critical' ? 'VelarOS 安全防护' : 'VelarOS 安全防护提醒',
      summary: analysis.summary,
      severity: analysis.level,
      generatedBy: 'fallback',
      sections: [
        {
          title: '环境压力',
          body: analysis.reasons.isEmpty
            ? '当前系统指标未超过安全阈值。'
            : `触发项：${analysis.reasons.join('、')}。`,
          tone: analysis.level === 'critical' ? 'danger' : 'warning',
        },
        {
          title: 'VelarOS 进程',
          body: `当前 VelarOS RSS 约 ${Math.round(
            telemetry.velarosProcess.memoryBytes / 1024 / 1024
          )} MiB，进程 CPU ${isPresent(telemetry.velarosProcess.cpuPercent)
            ? `${Math.round(telemetry.velarosProcess.cpuPercent)}%`
            : '未知'}。`,
          tone: 'neutral',
        },
      ],
      evidence: analysis.reasons,
      options: [
        {
          actionId: 'stop-session',
          label: '立即终止 session',
          description: '停止当前模型执行，优先释放主链路压力。',
          command: 'abort-session',
        },
        {
          actionId: 'stop-session-background-tasks',
          label: '停止后台任务',
          description: '终止当前 session 名下后台任务，减少持续资源占用。',
          command: 'terminate-background-tasks',
        },
        {
          actionId: 'keep-running',
          label: '继续观察',
          description: '记录用户确认，暂不打断当前执行。',
          command: 'continue-monitoring',
        },
      ],
    }
  }

  private createAlertActionFromReportOption(
    option: SystemSafetyReportOption,
    fallbackActions: Record<SystemSafetyAlertAction['id'], SystemSafetyAlertAction>
  ): Nullable<SystemSafetyAlertAction> {
    const fallback = fallbackActions[option.actionId]
    if (!fallback) return null

    return {
      ...fallback,
      label: option.label || fallback.label,
      description: option.description || fallback.description,
      command: option.command,
    }
  }

  private toOptionalLogResult(
    value: SystemSafetyEmergencyStopRequest['observedRisk']
  ): string | undefined {
    if (!isPresent(value)) return undefined
    return value
  }
}

export {
  type SystemSafetyChatReplyGenerationInput,
  SystemSafetyJsonlLogStore,
  type SystemSafetyReportGenerationInput,
  SystemSafetyService,
  type SystemSafetyServiceOptions,
  type SystemSafetySessionController,
}
