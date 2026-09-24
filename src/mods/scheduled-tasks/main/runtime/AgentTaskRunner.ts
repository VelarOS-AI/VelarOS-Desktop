import type { WorkspaceRootServiceApi } from '@main/platform/application/services/WorkspaceRootService'
/**
 * AgentScheduledTaskRunner — 定时任务的具体执行器。
 *
 * 到点时把 `task.prompt` 作为一条用户消息，在 `task.workspaceRoot` 上下文里起一轮
 * 无头（headless）主 Agent 执行：复用 {@link SoloExecutionService}，同时把执行流投影到
 * 既有聊天 worker-thread stream，供任务页右侧详情实时展示。
 *
 * 设计原则：**绝不向调度 tick / 应用启动抛错**。任何异常都被捕获并转成
 * `{ status: 'failed', detail }`，由 {@link ScheduledTaskService} 记录到运行历史。
 *
 * NOTE（未验证）：实时模型执行链路无法在无 Electron 运行时下端到端验证；
 * 此处只保证「构造配置 + 调用 SoloExecutionService + 全量兜底」在类型与防御层面正确。
 */
import type { SoloExecutionService } from '@velaros-ai/agent'
import {
  ExecutionEventBus,
  isExecutionModeActive,
  normalizeExecutionModes,
} from '@velaros-ai/agent'
import type { StreamWorkerThreadPayload } from '@velaros-ai/agent/protocol'
import { reasoningLevelToThinkingDepth } from '@velaros-ai/agent/protocol'
import { ChatRuntimeEvents } from '@velaros-ai/agent/protocol'
import { isEmpty, isString, Log, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import type { ModelMessage } from 'ai'

import type { ScheduledTaskRunStatus } from '@velaros/ipc'
import type { ScheduledTask } from '@velaros/ipc'
import type { ScheduledTaskRunTranscript, ScheduledTaskTranscriptBlock } from '@velaros/ipc'
import { ScheduledTaskSessionPrefix } from '@velaros/ipc'

import { getSpaceDescriptor } from '@shared/capabilities/DesktopCapabilityScopeDescriptors'
import { WorkspaceSpaceKind } from '@shared/capabilities/DesktopCapabilityScopes'

import type { DesktopAgentRunnerConfig } from '../../../../main/agent/unattended/AgentConfig'
import {
  createDesktopAgentModelSelection,
  hasDesktopAgentModelSelection,
} from '../../../../main/agent/unattended/AgentConfig'
import { UnattendedRunTranscriptRecorder } from '../../../../main/agent/unattended/UnattendedRunTranscriptRecorder'
import type {
  UnattendedTaskChatStreamReceipt,
  UnattendedTaskChatStreamSink,
} from '../../../../main/agent/unattended/UnattendedTaskChatStream'
import { resolveUnattendedRunToolPolicy } from '../../../../main/agent/unattended/UnattendedTaskToolPolicy'
import type { ConfigServiceApi } from '../../../../main/platform/application/services/ConfigService'
import type { ExecutionChatConfigResolver } from '../../../../main/platform/domain/rules/ModelExecutionChatConfig'
import type { StorageCommitReceipt } from '../../../../main/platform/domain/types/StorageTypes'
import type { ToolBrowserRuntimeApi } from '../../../../main/tools/ToolTypes'
import type { ScheduledTaskLedgerStore } from '../storage/ScheduledTaskLedgerStore'
import type { ScheduledTaskTranscriptStore } from '../storage/ScheduledTaskTranscriptStore'

import {
  buildFallbackScheduledTaskLedgerUpdate,
  buildScheduledTaskLedgerDocument,
  buildScheduledTaskLedgerPromptContext,
  classifyScheduledTaskLedgerStatus,
} from './ScheduledTaskLedger'
import { type ScheduledTaskLedgerSummarizer } from './ScheduledTaskLedgerSummarizer'
import { resolveScheduledTaskRunOutcome } from './ScheduledTaskRunOutcome'

const log = Log.tag('AgentScheduledTaskRunner')

const ScheduledTaskTerminatedDetail = '定时任务运行已被终止。'

interface AgentScheduledTaskRunnerOptions {
  resolveExecutionChatConfig: ExecutionChatConfigResolver
  workspaceRootService?: Pick<
    WorkspaceRootServiceApi,
    'runWithRootOverride' | 'runWithBrowserWorkspace' | 'getBrowserSiteContext'
  >
  browserRuntime?: Pick<ToolBrowserRuntimeApi, 'openPage' | 'closeSession'>
  stream?: UnattendedTaskChatStreamSink
  ledgerStore?: ScheduledTaskLedgerStore
  ledgerSummarizer: ScheduledTaskLedgerSummarizer
}

/** 回执只在主进程运行 owner 之间传递，不进入 IPC 的任务运行 DTO。 */
export interface AgentScheduledTaskRunResult {
  status: Extract<ScheduledTaskRunStatus, 'success' | 'failed' | 'skipped'>
  detail?: string
  recovery?: UnattendedTaskChatStreamReceipt
  /** 本次 run 的最终转录写入结果；流中间快照不能代替终态提交。 */
  transcriptCommit?: StorageCommitReceipt
}

export class AgentScheduledTaskRunner {
  private readonly ledgerSummarizer: ScheduledTaskLedgerSummarizer

  constructor(
    private readonly soloExecutionService: SoloExecutionService,
    private readonly configService: ConfigServiceApi,
    /** transcript 存储；提供时把每次运行的执行流写到单文件供回放。 */
    private readonly transcriptStore: ScheduledTaskTranscriptStore | undefined,
    private readonly options: AgentScheduledTaskRunnerOptions
  ) {
    this.ledgerSummarizer = options.ledgerSummarizer
  }

  public async run(
    task: ScheduledTask,
    signal: AbortSignal,
    runId: string
  ): Promise<AgentScheduledTaskRunResult> {
    const startedAt = Date.now()
    const sourceSessionId = `${ScheduledTaskSessionPrefix}${task.id}`
    const recoveryAbort = new AbortController()
    const executionSignal = AbortSignal.any([signal, recoveryAbort.signal])
    const recorder = new UnattendedRunTranscriptRecorder()
    const previousLedger = this.loadTaskLedger(task.id)
    let recovery: UnattendedTaskChatStreamReceipt | undefined
    try {
      if (signal.aborted) {
        const detail = '执行前已被取消。'
        const transcriptCommit = this.persistTranscript(
          task,
          runId,
          startedAt,
          'skipped',
          detail,
          recorder
        )
        await this.updateLedgerAfterRun(
          task,
          runId,
          startedAt,
          'skipped',
          detail,
          recorder,
          previousLedger
        )
        return { status: 'skipped', detail: '执行前已被取消。', transcriptCommit }
      }

      const config = this.buildAgentConfig(task)
      const hasModelConfig = hasDesktopAgentModelSelection(config)
      const missingModelDetail = '尚未配置模型供应商或模型，已跳过本次定时任务。'
      if (!hasModelConfig) {
        const transcriptCommit = this.persistTranscript(
          task,
          runId,
          startedAt,
          'skipped',
          missingModelDetail,
          recorder
        )
        await this.updateLedgerAfterRun(
          task,
          runId,
          startedAt,
          'skipped',
          missingModelDetail,
          recorder,
          previousLedger
        )
        return { status: 'skipped', detail: missingModelDetail, transcriptCommit }
      }

      const workspaceRuntimeIssue = this.resolveWorkspaceRuntimeIssue(task)
      if (workspaceRuntimeIssue) {
        const transcriptCommit = this.persistTranscript(
          task,
          runId,
          startedAt,
          'skipped',
          workspaceRuntimeIssue,
          recorder
        )
        await this.updateLedgerAfterRun(
          task,
          runId,
          startedAt,
          'skipped',
          workspaceRuntimeIssue,
          recorder,
          previousLedger
        )
        return { status: 'skipped', detail: workspaceRuntimeIssue, transcriptCommit }
      }

      const messages: ModelMessage[] = [this.buildTaskUserMessage(task, previousLedger)]
      recovery =
        this.options.stream?.start(sourceSessionId, (error) => recoveryAbort.abort(error)) ||
        undefined
      this.emitWorkerLifecycle(task, runId, sourceSessionId, 'started', 'running', startedAt, null)
      if (this.options.stream) {
        this.persistTranscriptSnapshot(task, runId, startedAt, null, 'running', null, recorder)
      }

      // 旁路监听执行流累积 transcript；tap 自身被兜底，绝不让记录失败打断执行。
      const streamBus = this.createStreamEventBus(sourceSessionId)
      const events = streamBus
        .forWorkerExecution({
          threadId: runId,
          activationId: runId,
          taskId: task.id,
          title: task.name,
        })
        .withAgentTap((event) => {
          try {
            recorder.handle(event)
            this.persistTranscriptSnapshot(task, runId, startedAt, null, 'running', null, recorder)
          } catch (tapError) {
            log.warn('定时任务 transcript 记录失败', {
              taskId: task.id,
              error: AppError.getMessage(tapError),
            })
          }
        })

      await this.runInTaskWorkspace(task, sourceSessionId, executionSignal, async () => {
        await this.soloExecutionService.run({
          sourceSessionId,
          messages,
          config,
          abortSignal: executionSignal,
          events,
        })
      })

      recoveryAbort.signal.throwIfAborted()
      if (signal.aborted) {
        const detail = getAbortDetail(signal)
        const transcriptCommit = this.persistTranscript(
          task,
          runId,
          startedAt,
          'skipped',
          detail,
          recorder
        )
        await this.updateLedgerAfterRun(
          task,
          runId,
          startedAt,
          'skipped',
          detail,
          recorder,
          previousLedger
        )
        this.emitWorkerLifecycle(
          task,
          runId,
          sourceSessionId,
          'failed',
          'aborted',
          Date.now(),
          detail
        )
        this.options.stream?.emitRuntime(
          sourceSessionId,
          ChatRuntimeEvents.aborted(detail, undefined, 'EXECUTION_ABORTED')
        )
        return { status: 'skipped', detail, recovery, transcriptCommit }
      }

      const outcome = resolveScheduledTaskRunOutcome(recorder.getBlocks())
      if (outcome.status !== 'success') {
        const detail = outcome.detail ?? '定时任务未确认完成。'
        const transcriptCommit = this.persistTranscript(
          task,
          runId,
          startedAt,
          outcome.status,
          detail,
          recorder
        )
        await this.updateLedgerAfterRun(
          task,
          runId,
          startedAt,
          outcome.status,
          detail,
          recorder,
          previousLedger
        )
        this.emitWorkerLifecycle(
          task,
          runId,
          sourceSessionId,
          'failed',
          'failed',
          Date.now(),
          detail
        )
        this.options.stream?.emitRuntime(sourceSessionId, ChatRuntimeEvents.error(detail))
        return { ...outcome, recovery, transcriptCommit }
      }

      const transcriptCommit = this.persistTranscript(
        task,
        runId,
        startedAt,
        'success',
        null,
        recorder
      )
      await this.updateLedgerAfterRun(
        task,
        runId,
        startedAt,
        'success',
        null,
        recorder,
        previousLedger
      )
      this.emitWorkerLifecycle(
        task,
        runId,
        sourceSessionId,
        'completed',
        'completed',
        Date.now(),
        null
      )
      this.options.stream?.emitRuntime(sourceSessionId, ChatRuntimeEvents.done())
      return { status: 'success', recovery, transcriptCommit }
    } catch (error) {
      if (signal.aborted) {
        const detail = getAbortDetail(signal)
        const transcriptCommit = this.persistTranscript(
          task,
          runId,
          startedAt,
          'skipped',
          detail,
          recorder
        )
        await this.updateLedgerAfterRun(
          task,
          runId,
          startedAt,
          'skipped',
          detail,
          recorder,
          previousLedger
        )
        this.emitWorkerLifecycle(
          task,
          runId,
          sourceSessionId,
          'failed',
          'aborted',
          Date.now(),
          detail
        )
        this.options.stream?.emitRuntime(
          sourceSessionId,
          ChatRuntimeEvents.aborted(detail, undefined, 'EXECUTION_ABORTED')
        )
        return { status: 'skipped', detail, recovery, transcriptCommit }
      }
      const message = AppError.getMessage(error)
      log.warn('定时任务执行失败', { taskId: task.id, error: message })
      const transcriptCommit = this.persistTranscript(
        task,
        runId,
        startedAt,
        'failed',
        message,
        recorder
      )
      await this.updateLedgerAfterRun(
        task,
        runId,
        startedAt,
        'failed',
        message,
        recorder,
        previousLedger
      )
      this.emitWorkerLifecycle(
        task,
        runId,
        sourceSessionId,
        'failed',
        'failed',
        Date.now(),
        message
      )
      this.options.stream?.emitRuntime(sourceSessionId, ChatRuntimeEvents.error(message))
      return { status: 'failed', detail: message, recovery, transcriptCommit }
    }
  }

  /** 把累积的 transcript 写到单文件；存储未注入或写入失败都不影响运行结果。 */
  private persistTranscript(
    task: ScheduledTask,
    runId: string,
    startedAt: number,
    status: ScheduledTaskRunTranscript['status'],
    detail: Nullable<string>,
    recorder: UnattendedRunTranscriptRecorder
  ): StorageCommitReceipt {
    return this.persistTranscriptSnapshot(
      task,
      runId,
      startedAt,
      Date.now(),
      status,
      detail,
      recorder
    )
  }

  private persistTranscriptSnapshot(
    task: ScheduledTask,
    runId: string,
    startedAt: number,
    finishedAt: Nullable<number>,
    status: ScheduledTaskRunTranscript['status'],
    detail: Nullable<string>,
    recorder: UnattendedRunTranscriptRecorder
  ): StorageCommitReceipt {
    if (!this.transcriptStore) return { status: 'not-committed', reason: 'unavailable' }
    return this.transcriptStore.save(
      this.buildTranscriptSnapshot(task, runId, startedAt, finishedAt, status, detail, recorder)
    )
  }

  private buildTranscriptSnapshot(
    task: ScheduledTask,
    runId: string,
    startedAt: number,
    finishedAt: Nullable<number>,
    status: ScheduledTaskRunTranscript['status'],
    detail: Nullable<string>,
    recorder: UnattendedRunTranscriptRecorder
  ): ScheduledTaskRunTranscript {
    const blocks: ScheduledTaskTranscriptBlock[] = recorder.getBlocks()
    return {
      version: 1,
      runId,
      taskId: task.id,
      taskName: task.name,
      prompt: task.prompt,
      startedAt,
      finishedAt,
      status,
      detail,
      blocks,
    }
  }

  private createStreamEventBus(sourceSessionId: string): ExecutionEventBus {
    if (!this.options.stream) return ExecutionEventBus.noop()

    return new ExecutionEventBus({
      agent: (event) => this.options.stream?.emitAgent(sourceSessionId, event),
      state: (payload) => this.options.stream?.emitRuntime(sourceSessionId, payload),
    })
  }

  private emitWorkerLifecycle(
    task: ScheduledTask,
    runId: string,
    sourceSessionId: string,
    event: Extract<StreamWorkerThreadPayload['event'], 'started' | 'completed' | 'failed'>,
    status: NonNullable<StreamWorkerThreadPayload['status']>,
    timestamp: number,
    detail: Nullable<string>
  ): void {
    this.options.stream?.emitAgent(sourceSessionId, {
      type: 'worker-thread',
      payload: {
        kind: 'worker-thread',
        event,
        threadId: runId,
        activationId: runId,
        taskId: task.id,
        nodeId: null,
        title: task.name,
        agentName: null,
        roleId: null,
        phase: null,
        status,
        capabilityTarget: null,
        dag: null,
        timestamp,
        input: event === 'started' ? task.prompt : undefined,
        summary: detail,
        error: status === 'failed' || status === 'aborted' ? detail : null,
        model: task.model ?? null,
        mode: 'async',
      },
    })
  }

  /**
   * 从 chatConfig + 系统配置组装一份最小可用的 {@link DesktopAgentRunnerConfig}。
   *
   * 只装配后台任务执行需要的配置子集：模型凭据、
   * 工作区上下文、unattended surface 与精确工具白名单（`UnattendedTaskToolPolicy`）。
   * sessionId / abortController / execution 由 SoloExecutionService 内部补齐。
   */
  private buildAgentConfig(task: ScheduledTask): DesktopAgentRunnerConfig {
    const chatConfig = this.options.resolveExecutionChatConfig(
      this.configService.chatConfig,
      this.configService.systemConfig,
      {
        provider: toOptional(task.provider),
        model: task.model,
      }
    )
    const reasoningLevel = toOptional(task.reasoningLevel)
    const executionModes = normalizeExecutionModes(task.executionModes)
    const toolPolicy = resolveUnattendedRunToolPolicy({
      space: this.resolveTaskSpace(task),
      promptFeatures: task.promptFeatures,
      executionModes,
    })

    return {
      modelSelection: createDesktopAgentModelSelection(chatConfig, {
        reasoningLevel,
        thinkingDepth: reasoningLevel
          ? reasoningLevelToThinkingDepth(reasoningLevel)
          : this.configService.systemConfig.thinkingDepth,
      }),
      scope: this.resolveTaskSpace(task),
      reasoningLevel,
      thinkingDepth: reasoningLevel
        ? reasoningLevelToThinkingDepth(reasoningLevel)
        : this.configService.systemConfig.thinkingDepth,
      // 无人值守：不创建确认卡。精确白名单之外不可见；白名单内仍只自动放行显式低风险操作，
      // 高风险、人工确认和所有等待用户输入的请求都由 ToolContext 直接拒绝，避免后台挂起。
      permissionConfirmationMode: 'never-ask',
      // 无 UI 应答确认卡：低风险可自动批准，高风险/人工确认由 ToolContext 直接拒绝。
      unattended: true,
      executionIsolationEnabled: false,
      promptFeatures: toolPolicy.promptFeatures,
      executionModes,
      tools: toolPolicy.tools,
      browserActionPolicy: toolPolicy.browserActionPolicy,
      agentSurfaceId: 'unattended',
    }
  }

  private buildTaskPrompt(task: ScheduledTask, previousLedger: Nullable<string>): string {
    const space = this.resolveTaskSpace(task)
    const lines = [
      '当前运行上下文：VelarOS 后台定时任务。',
      '这不是普通聊天；请按无人值守的定时任务执行。',
      `任务名称：${task.name}`,
      `任务 ID：${task.id}`,
      `执行空间：${space}`,
    ]
    if (getSpaceDescriptor(space).binding === 'site' && task.browserUrl) {
      lines.push(`浏览器入口 URL：${task.browserUrl}`)
    }
    if (task.workspaceRoot) {
      lines.push(`关联工作区目录：${task.workspaceRoot}`)
    }
    if (task.lastRunStatus === 'interrupted') {
      lines.push(
        '上次运行的实际结果未确认。本次由用户重新发起；先核对当前状态与已发生的变更，避免重复执行已有副作用的操作。'
      )
    }
    const executionModes = normalizeExecutionModes(task.executionModes)
    if (isExecutionModeActive('plan', executionModes)) lines.push('计划模式：已开启')
    if (isExecutionModeActive('goal', executionModes)) lines.push('目标模式：已开启')
    if (task.attachments?.length) {
      lines.push('', '附件：')
      task.attachments.forEach((attachment, index) => {
        lines.push(`${index + 1}. ${this.formatAttachmentSummary(attachment)}`)
      })
    }
    const ledgerPromptContext = buildScheduledTaskLedgerPromptContext(previousLedger)
    if (ledgerPromptContext) {
      lines.push(
        '',
        '任务执行账本（只作为历史上下文；如果与当前事实冲突，以当前事实为准）：',
        ledgerPromptContext
      )
    }
    lines.push(
      '',
      '后台任务执行要求：',
      '- 不要等待用户交互；若无法继续，请给出清晰原因。',
      '- 不要派发子 Agent、创建后台进程或尝试打开/操控 VelarOS 界面。',
      '- 只能使用本次定时任务白名单中可见的工具；不要尝试发现、安装或申请其它工具。',
      '- 无法理解任务目标、上下文或约束时，直接拒绝执行；不要猜测、不要试探性操作，避免意外影响环境。',
      '- 不要生成面向聊天页面的详细收尾总结；执行记录会由系统单独生成任务执行账本摘要。',
      '- 完成后最终回复保持极短：成功只需回复“完成。”；阻塞、失败、拒绝或中断只用一句话说明原因。',
      '',
      '任务提示词：',
      task.prompt
    )
    return lines.join('\n')
  }

  private buildTaskUserMessage(
    task: ScheduledTask,
    previousLedger: Nullable<string>
  ): ModelMessage {
    const text = this.buildTaskPrompt(task, previousLedger)
    const imageAttachments = task.serializedImageAttachments ?? []
    if (isEmpty(imageAttachments)) return { role: 'user', content: text }

    return {
      role: 'user',
      content: [
        { type: 'text', text },
        ...imageAttachments.map((attachment) => ({
          type: 'image' as const,
          image: attachment.data,
          mediaType: attachment.mediaType,
        })),
      ],
    }
  }

  private loadTaskLedger(taskId: string): Nullable<string> {
    try {
      return this.options.ledgerStore?.load(taskId) ?? null
    } catch (error) {
      log.warn('读取定时任务执行账本失败', { taskId, error: AppError.getMessage(error) })
      return null
    }
  }

  private async updateLedgerAfterRun(
    task: ScheduledTask,
    runId: string,
    startedAt: number,
    runStatus: ScheduledTaskRunStatus,
    detail: Nullable<string>,
    recorder: UnattendedRunTranscriptRecorder,
    previousLedger: Nullable<string>
  ): Promise<void> {
    const store = this.options.ledgerStore
    if (!store) return

    const finishedAt = Date.now()
    const transcript = this.buildTranscriptSnapshot(
      task,
      runId,
      startedAt,
      finishedAt,
      runStatus,
      detail,
      recorder
    )
    const ledgerStatus = classifyScheduledTaskLedgerStatus(runStatus, detail)
    const input = {
      task,
      runId,
      startedAt,
      finishedAt,
      runStatus,
      ledgerStatus,
      detail,
      previousLedger,
      transcript,
    }

    try {
      const update = await this.ledgerSummarizer.summarize(input)
      store.save(
        task.id,
        buildScheduledTaskLedgerDocument(task, update, previousLedger, { expectedRunId: runId })
      )
    } catch (error) {
      const fallback = buildFallbackScheduledTaskLedgerUpdate({
        ...input,
        fallbackReason: AppError.getMessage(error),
      })
      try {
        store.save(
          task.id,
          buildScheduledTaskLedgerDocument(task, fallback, previousLedger, {
            expectedRunId: runId,
          })
        )
      } catch (writeError) {
        log.warn('写入定时任务执行账本 fallback 失败', {
          taskId: task.id,
          runId,
          error: AppError.getMessage(writeError),
        })
      }
    }
  }

  private formatAttachmentSummary(
    attachment: NonNullable<ScheduledTask['attachments']>[number]
  ): string {
    const meta = [
      attachment.kind,
      attachment.mediaType,
      this.formatByteSize(attachment.size),
      attachment.path ? `path: ${attachment.path}` : null,
    ].filter((part): part is string => !!part)

    return `${attachment.name} (${meta.join(', ')})`
  }

  private formatByteSize(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  }

  private resolveWorkspaceRuntimeIssue(task: ScheduledTask): Nullable<string> {
    if (getSpaceDescriptor(this.resolveTaskSpace(task)).binding !== 'site') return null
    if (!task.browserUrl?.trim()) return '浏览器工作区定时任务缺少 URL，已跳过本次执行。'
    if (!this.options.workspaceRootService?.runWithBrowserWorkspace)
      return '浏览器工作区定时任务需要工作区运行时，当前运行时未接入，已跳过本次执行。'
    if (!this.options.browserRuntime?.openPage)
      return '浏览器工作区定时任务需要无头浏览器运行时，当前运行时未接入，已跳过本次执行。'
    return null
  }

  private async runInTaskWorkspace(
    task: ScheduledTask,
    sourceSessionId: string,
    signal: AbortSignal,
    action: () => Promise<void>
  ): Promise<void> {
    const space = this.resolveTaskSpace(task)
    if (getSpaceDescriptor(space).binding === 'site' && task.browserUrl?.trim()) {
      const workspaceRootService = this.options.workspaceRootService
      const browserRuntime = this.options.browserRuntime
      await workspaceRootService!.runWithBrowserWorkspace(
        sourceSessionId,
        task.browserUrl,
        async () => {
          const browserContext = workspaceRootService!.getBrowserSiteContext(sourceSessionId)
          if (!browserContext) throw new AppError('VALIDATION', '无法创建浏览器工作区上下文。')
          await browserRuntime!.openPage(sourceSessionId, browserContext, signal)
          try {
            await action()
          } finally {
            await browserRuntime!.closeSession(sourceSessionId).catch((error) => {
              log.warn('定时任务浏览器后台 session 关闭失败', {
                taskId: task.id,
                error: AppError.getMessage(error),
              })
            })
          }
        }
      )
      return
    }

    if (task.workspaceRoot?.trim() && this.options.workspaceRootService?.runWithRootOverride) {
      await this.options.workspaceRootService.runWithRootOverride(
        sourceSessionId,
        task.workspaceRoot,
        action
      )
      return
    }

    await action()
  }

  private resolveTaskSpace(task: ScheduledTask): WorkspaceSpaceKind {
    return (
      task.space ??
      (task.browserUrl
        ? WorkspaceSpaceKind.Browser
        : task.workspaceRoot
          ? WorkspaceSpaceKind.Project
          : WorkspaceSpaceKind.System)
    )
  }
}

function getAbortDetail(signal: AbortSignal): string {
  if (isString(signal.reason) && signal.reason.trim() !== '') return signal.reason
  if (signal.reason instanceof Error && signal.reason.message.trim() !== '')
    return signal.reason.message
  return ScheduledTaskTerminatedDetail
}
