import { FlaggedTaskService } from '../../agent/FlaggedTaskService'
import type { ConfigService } from '../../config/Service'
import { bindFlaggedTaskService } from '../../tools/collections/builtin/FlagTask.tool'
import type { ExecutionRuntime, WorkspaceRuntime } from '../RuntimeTypes'

/**
 * 建议任务卡：flag_task 工具的账本与采纳执行器。工具经模块级绑定拿到
 * 服务（工具定义在 registry 构建期即存在，服务此刻才可组装）。
 */
export function assembleFlaggedTask(deps: {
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
    executionRuntime.resolveExecutionChatConfig
  )
  bindFlaggedTaskService(flaggedTaskService)
  return { flaggedTaskService }
}
