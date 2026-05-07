import { systemOverviewTools } from './system/SystemOverviewTools'
import { systemProjectTools } from './system/SystemProjectTools'
import { systemRuntimeTools } from './system/SystemRuntimeTools'
import { systemSelfIterationTools } from './system/SystemSelfIterationTools'
import { systemWorkspaceTools } from './system/SystemWorkspaceTools'

export const systemTools = {
  ...systemOverviewTools,
  ...systemProjectTools,
  list_processes: systemRuntimeTools.list_processes,
  list_open_ports: systemRuntimeTools.list_open_ports,
  global_search: systemRuntimeTools.global_search,
  manage_workspace_roots: systemWorkspaceTools.manage_workspace_roots,
  refresh_shell_environment: systemRuntimeTools.refresh_shell_environment,
  list_background_tasks: systemRuntimeTools.list_background_tasks,
  open_path: systemWorkspaceTools.open_path,
  reveal_path: systemWorkspaceTools.reveal_path,
  open_application: systemWorkspaceTools.open_application,
  run_system_command: systemRuntimeTools.run_system_command,
  ...systemSelfIterationTools,
}
