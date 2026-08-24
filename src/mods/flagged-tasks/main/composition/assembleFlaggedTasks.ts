import { unattendedTaskChatStream } from '../../../../main/agent/unattended/UnattendedTaskChatStream'
import type { ExecutionRuntime, WorkspaceRuntime } from '../../../../main/bootstrap/RuntimeTypes'
import type { ConfigService } from '../../../../main/config/Service'
import { FlaggedTaskService } from '../runtime/FlaggedTaskService'
import { bindFlaggedTaskService } from '../tools/FlagTask.tool'

/**
 * 建议任务卡：`task:flag` 工具的账本与采纳执行器。工具经模块级绑定拿到
 * 服务（工具定义在 registry 构建期即存在，服务此刻才可组装）。
 */
export function assembleFlaggedTasksMod(deps: {
  executionRuntime: ExecutionRuntime
  configService: ConfigService
  workspaceRuntime: WorkspaceRuntime
}) {
  const { executionRuntime, configService, workspaceRuntime } = deps
  const flaggedTaskService = new FlaggedTaskService(
    executionRuntime.soloExecutionService,
    configService,
    {
      getActiveRootPath: (sessionId) =>
        workspaceRuntime.workspaceRootService.getActiveRootPath(sessionId),
      runWithRootOverride: (sessionId, rootPath, action) =>
        workspaceRuntime.workspaceRootService.runWithRootOverride(sessionId, rootPath, action),
    },
    executionRuntime.resolveExecutionChatConfig,
    undefined,
    unattendedTaskChatStream
  )
  bindFlaggedTaskService(flaggedTaskService)
  return { flaggedTaskService }
}
