import { structureToolDescriptionsForCategory } from '@velaros/core/utils/ToolDescription'

import { systemFileTools } from './Files.tool'
import { systemOverviewTools } from './Overview.tool'
import { systemProjectTools } from './Projects'
import { systemRuntimeTools } from './Runtime.tool'
import { systemWorkspaceTools } from './Workspace.tool'

/**
 * 系统控制工具集合。
 *
 * system-control 类别下的公开工具名在这里汇总；具体实现按 overview/project/runtime/
 * workspace 分模块维护。
 *
 * 注意：system-control 保留系统运行环境的 run_command；workspace-execute 另有项目工作区命令。
 */
const rawSystemTools = {
  /** 系统级文件读取（无工作区路径限制）。 */
  read_any_file: systemFileTools.read_any_file,
  /** 系统级轻量文本编辑（无工作区路径限制）。 */
  edit_any_file: systemFileTools.edit_any_file,
  /** 系统总览和项目相关能力。 */
  ...systemOverviewTools,
  ...systemProjectTools,
  /** 全局搜索、shell 环境、系统命令、端口和后台任务。 */
  run_command: systemRuntimeTools.run_command,
  global_search: systemRuntimeTools.global_search,
  refresh_shell_environment: systemRuntimeTools.refresh_shell_environment,
  list_background_tasks: systemRuntimeTools.list_background_tasks,
  list_open_ports: systemRuntimeTools.list_open_ports,
  /** 工作区 root 管理和系统路径/应用打开。 */
  manage_workspace_roots: systemWorkspaceTools.manage_workspace_roots,
  open_path: systemWorkspaceTools.open_path,
  reveal_path: systemWorkspaceTools.reveal_path,
  open_application: systemWorkspaceTools.open_application,
}

export const systemTools = structureToolDescriptionsForCategory(rawSystemTools, 'system-control')
