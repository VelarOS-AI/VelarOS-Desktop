import type { ConfigService } from '../../config/Service'
import { AgentScheduledTaskRunner } from '../../scheduler/AgentTaskRunner'
import { scheduledTaskChatStream } from '../../scheduler/ScheduledTaskChatStream'
import { ScheduledTaskModelLedgerSummarizer } from '../../scheduler/ScheduledTaskLedgerSummarizer'
import { ScheduledTaskRepository } from '../../scheduler/ScheduledTaskRepository'
import { ScheduledTaskService } from '../../scheduler/ScheduledTaskService'
import { ScheduledTaskLedgerFileStore } from '../../storage/scheduler/ScheduledTaskLedgerStore'
import { ScheduledTaskTranscriptFileStore } from '../../storage/scheduler/ScheduledTaskTranscriptStore'
import type { SystemNotificationService } from '../../system/notifications/SystemNotificationService'
import type { ExecutionRuntime, WorkspaceRuntime } from '../RuntimeTypes'

/**
 * 定时任务：SQLite 存储 + 无头 agent 执行器 + 调度服务。tick 在 MainServices.warmup 启动。
 * transcript 单文件存储在 runner（写入执行流）和 service（按运行历史保留集合清理）间共享。
 *
 * scheduler 晚于 executionRuntime 构建，此处回填定时任务管理能力，
 * 让 scheduling 分类的工具能读到列表/更新/删除/立即运行。
 */
export function assembleScheduler(deps: {
  executionRuntime: ExecutionRuntime
  configService: ConfigService
  workspaceRuntime: WorkspaceRuntime
  systemNotificationService: SystemNotificationService
}) {
  const { executionRuntime, configService, workspaceRuntime, systemNotificationService } = deps
  const scheduledTaskTranscriptStore = new ScheduledTaskTranscriptFileStore()
  const scheduledTaskLedgerStore = new ScheduledTaskLedgerFileStore()
  const scheduledTaskLedgerSummarizer = new ScheduledTaskModelLedgerSummarizer(configService, {
    modelResolver: executionRuntime.agentModelResolver,
    resolveExecutionChatConfig: executionRuntime.resolveExecutionChatConfig,
  })
  const scheduledTaskService = new ScheduledTaskService(
    new ScheduledTaskRepository(),
    new AgentScheduledTaskRunner(
      executionRuntime.soloExecutionService,
      configService,
      scheduledTaskTranscriptStore,
      {
        workspaceRootService: workspaceRuntime.workspaceRootService,
        browserRuntime: executionRuntime.browserRuntime,
        stream: scheduledTaskChatStream,
        ledgerStore: scheduledTaskLedgerStore,
        ledgerSummarizer: scheduledTaskLedgerSummarizer,
        resolveExecutionChatConfig: executionRuntime.resolveExecutionChatConfig,
      }
    ),
    {
      transcriptStore: scheduledTaskTranscriptStore,
      ledgerStore: scheduledTaskLedgerStore,
      systemNotificationService,
    }
  )
  executionRuntime.contextHelper.attachSchedulingService(scheduledTaskService)
  return { scheduledTaskService }
}
