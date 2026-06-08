import { structureToolDescriptionsForCategory } from '@velaros/core/utils/ToolDescription'

import { atomicTools } from './Atomic.tool'
import { systemOverviewTools } from './Overview.tool'
import { systemProjectDiscoveryTools } from './ProjectDiscovery.tool'
import { systemProjectRuntimeTools } from './ProjectRuntime.tool'
import { systemRuntimeTools } from './Runtime.tool'
import { systemWorkspaceTools } from './Workspace.tool'

const systemProjectTools = {
  discover_projects: systemProjectDiscoveryTools.discover_projects,
  list_recent_projects: systemProjectDiscoveryTools.list_recent_projects,
  infer_active_project: systemProjectDiscoveryTools.infer_active_project,
  get_project_context: systemProjectDiscoveryTools.get_project_context,
  read_recent_logs: systemProjectRuntimeTools.read_recent_logs,
  associate_processes_with_projects: systemProjectRuntimeTools.associate_processes_with_projects,
  summarize_current_dev_environment: systemProjectRuntimeTools.summarize_current_dev_environment,
  diagnose_dev_runtime: systemProjectRuntimeTools.diagnose_dev_runtime,
}

/**
 * 系统控制工具集合。
 *
 * system-control 类别下的公开工具名在这里汇总；具体实现按 overview/project/runtime/
 * workspace 分模块维护。
 *
 * 注意：system-control 保留系统运行环境的 run_command；workspace-execute 另有项目工作区命令。
 */
const rawSystemTools = {
  /** 系统级 Atomic 原子文件工具（工作区外读写/搜索）。 */
  ...atomicTools,
  /** 系统总览相关能力。 */
  ...systemOverviewTools,
  /** 系统项目相关能力。 */
  ...systemProjectTools,
  /** 全局搜索、shell 环境、系统命令、端口和后台任务。 */
  ...systemRuntimeTools,
  /** 工作区 root 管理和系统路径/应用打开。 */
  ...systemWorkspaceTools
}

export const systemTools = structureToolDescriptionsForCategory(rawSystemTools, 'system-control')
