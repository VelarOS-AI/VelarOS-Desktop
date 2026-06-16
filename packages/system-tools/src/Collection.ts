import { structureToolDescriptionsForCategory } from '@velaros/core/utils/ToolDescription'

import { systemOverviewTools } from './Overview.tool'
import { systemPrimitiveTools } from './Primitive.tool'
import { systemProjectDiscoveryTools } from './ProjectDiscovery.tool'
import { systemProjectRuntimeTools } from './ProjectRuntime.tool'
import { systemRuntimeTools } from './Runtime.tool'
import { systemWorkspaceTools } from './Workspace.tool'

const systemProjectExtensionTools = {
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
 * 默认系统控制工具集合。
 *
 * 默认模型工具面收敛为少量正交 primitive。高层项目发现、运行时诊断留在
 * systemExtensionTools 单独启用；旧 atomic 名称已经退出注册面。
 *
 * 注意：system-control 的 shell primitive 名为 bash；项目工作区命令使用
 * ws_run_command。
 */
const rawSystemTools = {
  ...systemPrimitiveTools,
  get_system_overview: systemOverviewTools.get_system_overview,
  workspace_roots: systemWorkspaceTools.workspace_roots,
  workspace_add_root: systemWorkspaceTools.workspace_add_root,
  workspace_switch_root: systemWorkspaceTools.workspace_switch_root,
}

const rawSystemExtensionTools = {
  ...systemOverviewTools,
  ...systemProjectExtensionTools,
  ...systemRuntimeTools,
  ...systemWorkspaceTools,
}

export const systemTools = structureToolDescriptionsForCategory(rawSystemTools, 'system-control')
export const systemExtensionTools = structureToolDescriptionsForCategory(
  rawSystemExtensionTools,
  'system-control'
)
