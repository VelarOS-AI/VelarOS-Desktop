import { codingAnalysisTools } from './coding/CodingAnalysisTools'
import { workspaceKernelTools } from './workspace/WorkspaceKernelTools'
import { codingExecuteTools } from './coding/CodingExecuteTools'
import { codingGitTools } from './coding/CodingGitTools'
import { codingProjectInspectTools } from './coding/CodingProjectInspectTools'
import { codingSessionEditLogTools } from './coding/CodingSessionEditLogTools'
import { ideRefactorTools } from './coding/IdeRefactorTools'

/**
 * Workspace inspect tools.
 *
 * Single canonical surface for kernel-backed navigation:
 * velaros_workspace_read, velaros_workspace_search, velaros_workspace_list_files, symbols, …
 * Legacy aliases (read_file, list_files, …) are not registered.
 */
export const workspaceInspectTools = {
  find_unused_exports: codingAnalysisTools.find_unused_exports,
  read_symbol: codingAnalysisTools.read_symbol,
  get_project_info: codingProjectInspectTools.get_project_info,
  get_session_edit_log: codingSessionEditLogTools.get_session_edit_log,
  git_status: codingGitTools.git_status,
  git_diff: codingGitTools.git_diff,
  velaros_workspace_status: workspaceKernelTools.velaros_workspace_status,
  velaros_workspace_read: workspaceKernelTools.velaros_workspace_read,
  velaros_workspace_search: workspaceKernelTools.velaros_workspace_search,
  velaros_workspace_list_files: workspaceKernelTools.velaros_workspace_list_files,
  velaros_workspace_symbols: workspaceKernelTools.velaros_workspace_symbols,
  velaros_workspace_resolve_target: workspaceKernelTools.velaros_workspace_resolve_target,
  velaros_workspace_build_evidence: workspaceKernelTools.velaros_workspace_build_evidence,
  velaros_workspace_diff: workspaceKernelTools.velaros_workspace_diff,
}

/**
 * Workspace edit tools — full transaction-based mutations via kernel.
 */
export const workspaceEditTools = {
  velaros_workspace_prepare_edit: workspaceKernelTools.velaros_workspace_prepare_edit,
  velaros_workspace_apply_edit: workspaceKernelTools.velaros_workspace_apply_edit,
  velaros_workspace_validate: workspaceKernelTools.velaros_workspace_validate,
  velaros_workspace_rollback: workspaceKernelTools.velaros_workspace_rollback,
  velaros_workspace_run_batch: workspaceKernelTools.velaros_workspace_run_batch,
  move_file: ideRefactorTools.move_file,
  search_replace_in_files: ideRefactorTools.search_replace_in_files,
  rename_symbol: ideRefactorTools.rename_symbol,
}

/** Workspace execute tools: command execution and structured verification. */
export const workspaceExecuteTools = {
  run_command: codingExecuteTools.run_command,
  run_verification_plan: codingExecuteTools.run_verification_plan,
}
