/**
 * AgentScheduledTaskRunner — 定时任务的具体执行器。
 *
 * 到点时把 `task.prompt` 作为一条用户消息，在 `task.workspaceRoot` 上下文里起一轮
 * 无头（headless）主 Agent 执行：复用 {@link SoloExecutionService} + {@link ExecutionEventBus.noop}，
 * 不向任何窗口推流。
 *
 * 设计原则：**绝不向调度 tick / 应用启动抛错**。任何异常都被捕获并转成
 * `{ status: 'failed', detail }`，由 {@link ScheduledTaskService} 记录到运行历史。
 *
 * NOTE（未验证）：实时模型执行链路无法在无 Electron 运行时下端到端验证；
 * 此处只保证「构造配置 + 调用 SoloExecutionService + 全量兜底」在类型与防御层面正确。
 */
import type { ModelMessage } from 'ai'

import { AppError } from '@velaros/core/error'
import type {
  ScheduledTask,
  ScheduledTaskRunStatus,
} from '@velaros/core/types'
import type {
  ScheduledTaskRunTranscript,
  ScheduledTaskTranscriptBlock,
} from '@velaros/core/types'

import type { AgentRunnerConfig } from '../agent/AgentRunner'
import type { ConfigService } from '../config/Service'
import { ExecutionEventBus } from '../execution/Events'
import type { SoloExecutionService } from '../execution/Solo'
import type { ScheduledTaskTranscriptStore } from '../storage/scheduler/ScheduledTaskTranscriptStore'

import { ScheduledTaskTranscriptRecorder } from './ScheduledTaskTranscriptRecorder'

const log = Log.tag('AgentScheduledTaskRunner')

/** 定时任务无头执行使用的会话 id 前缀，便于在日志/后台任务里识别来源。 */
const ScheduledSessionPrefix = 'scheduled-task'

export class AgentScheduledTaskRunner {
  constructor(
    private readonly soloExecutionService: SoloExecutionService,
    private readonly configService: ConfigService,
    /** transcript 存储；提供时把每次运行的执行流写到单文件供回放。 */
    private readonly transcriptStore?: ScheduledTaskTranscriptStore
  ) {}

  public async run(
    task: ScheduledTask,
    signal: AbortSignal,
    runId: string
  ): Promise<{ status: ScheduledTaskRunStatus; detail?: string }> {
    const startedAt = Date.now()
    const recorder = new ScheduledTaskTranscriptRecorder()
    try {
      if (signal.aborted) {
        this.persistTranscript(task, runId, startedAt, 'skipped', '执行前已被取消。', recorder)
        return { status: 'skipped', detail: '执行前已被取消。' }
      }

      const chatConfig = this.configService.chatConfig
      const hasModelConfig = !chatConfig.provider.isBlank && !chatConfig.model.isBlank
      const missingModelDetail = '尚未配置模型供应商或模型，已跳过本次定时任务。'
      if (!hasModelConfig) {
        this.persistTranscript(task, runId, startedAt, 'skipped', missingModelDetail, recorder)
        return { status: 'skipped', detail: missingModelDetail }
      }

      const messages: ModelMessage[] = [{ role: 'user', content: task.prompt }]
      const config = this.buildAgentConfig()

      // 旁路监听执行流累积 transcript；tap 自身被兜底，绝不让记录失败打断执行。
      const events = ExecutionEventBus.noop().withAgentTap((event) => {
        try {
          recorder.handle(event)
        } catch (tapError) {
          log.warn('定时任务 transcript 记录失败', {
            taskId: task.id,
            error: AppError.getMessage(tapError),
          })
        }
      })

      await this.soloExecutionService.run({
        sourceSessionId: `${ScheduledSessionPrefix}:${task.id}`,
        messages,
        config,
        events,
      })

      this.persistTranscript(task, runId, startedAt, 'success', null, recorder)
      return { status: 'success' }
    } catch (error) {
      const message = AppError.getMessage(error)
      log.warn('定时任务执行失败', { taskId: task.id, error: message })
      this.persistTranscript(task, runId, startedAt, 'failed', message, recorder)
      return { status: 'failed', detail: message }
    }
  }

  /** 把累积的 transcript 写到单文件；存储未注入或写入失败都不影响运行结果。 */
  private persistTranscript(
    task: ScheduledTask,
    runId: string,
    startedAt: number,
    status: ScheduledTaskRunTranscript['status'],
    detail: Nullable<string>,
    recorder: ScheduledTaskTranscriptRecorder
  ): void {
    if (!this.transcriptStore) return
    const blocks: ScheduledTaskTranscriptBlock[] = recorder.getBlocks()
    const transcript: ScheduledTaskRunTranscript = {
      version: 1,
      runId,
      taskId: task.id,
      taskName: task.name,
      prompt: task.prompt,
      startedAt,
      finishedAt: Date.now(),
      status,
      detail,
      blocks,
    }
    this.transcriptStore.save(transcript)
  }

  /**
   * 从 chatConfig + 系统配置组装一份最小可用的 {@link AgentRunnerConfig}。
   *
   * 只复制 {@link ChatExecutionCoordinator} 中无头执行真正需要的子集：模型凭据、
   * 工作区上下文、权限确认模式（自动批准以便无人值守运行）。
   * sessionId / abortController / execution 由 SoloExecutionService 内部补齐。
   */
  private buildAgentConfig(): AgentRunnerConfig {
    const chatConfig = this.configService.chatConfig

    return {
      provider: chatConfig.provider,
      model: chatConfig.model,
      apiKey: chatConfig.apiKey,
      baseURL: chatConfig.baseURL,
      // 无人值守：强制 never-ask 自动批准。否则在 ask-every-time 下，工具确认卡会因 noop
      // 事件出口永远得不到回应而把这次执行（及该任务的 inFlight）永久挂起。
      // 取舍：创建定时任务本身即视为对其自主执行的授权（与 Computer Use 同理）。
      permissionConfirmationMode: 'never-ask',
      workspaceSandboxEnabled: false,
      autoMemoryEnabled: false,
    }
  }
}
