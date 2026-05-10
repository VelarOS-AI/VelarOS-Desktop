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
 *
 * 注意：run_command 已统一到 workspace-execute 类别，system-control 不再重复暴露命令执行器。
 */
export const systemTools = {
  /** 系统级文件读取（无工作区路径限制）。 */
  read_any_file: systemFileTools.read_any_file,
  /** 系统总览和项目相关能力。 */
  ...systemOverviewTools,
  ...systemProjectTools,
  /** 全局搜索、shell 环境、端口和后台任务。 */
  global_search: systemRuntimeTools.global_search,
  refresh_shell_environment: systemRuntimeTools.refresh_shell_environment,
  list_background_tasks: systemRuntimeTools.list_background_tasks,
  list_open_ports: systemRuntimeTools.list_open_ports,
  /** 工作区 root 管理和系统路径/应用打开。 */
  manage_workspace_roots: systemWorkspaceTools.manage_workspace_roots,
  open_path: systemWorkspaceTools.open_path,
  reveal_path: systemWorkspaceTools.reveal_path,
  open_application: systemWorkspaceTools.open_application,
  /** 自迭代目标进程管理工具。 */
  ...systemSelfIterationTools,
}
