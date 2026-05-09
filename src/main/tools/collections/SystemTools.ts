import { systemFileTools } from './system/SystemFileTools'
import { systemOverviewTools } from './system/SystemOverviewTools'
import { systemProjectTools } from './system/SystemProjectTools'
import { systemRuntimeTools } from './system/SystemRuntimeTools'
import { systemSelfIterationTools } from './system/SystemSelfIterationTools'
import { systemWorkspaceTools } from './system/SystemWorkspaceTools'

/**
 * 系统控制工具集合。
 *
 * system-control 类别下的公开工具名在这里汇总；具体实现按 overview/project/runtime/
 * workspace/self-iteration 分模块维护。
 */
export const systemTools = {
  /** 系统级文件读取（无工作区路径限制）。 */
  read_any_file: systemFileTools.read_any_file,
  /** 系统总览和项目相关能力。 */
  ...systemOverviewTools,
  ...systemProjectTools,
  /** 进程、端口、全局搜索和 shell 环境。 */
  list_processes: systemRuntimeTools.list_processes,
  list_open_ports: systemRuntimeTools.list_open_ports,
  global_search: systemRuntimeTools.global_search,
  /** 工作区 root 管理和系统路径/应用打开。 */
  manage_workspace_roots: systemWorkspaceTools.manage_workspace_roots,
  refresh_shell_environment: systemRuntimeTools.refresh_shell_environment,
  list_background_tasks: systemRuntimeTools.list_background_tasks,
  open_path: systemWorkspaceTools.open_path,
  reveal_path: systemWorkspaceTools.reveal_path,
  open_application: systemWorkspaceTools.open_application,
  run_system_command: systemRuntimeTools.run_system_command,
  /** 自迭代目标进程管理工具。 */
  ...systemSelfIterationTools,
}
