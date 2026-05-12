import { codingAnalysisTools } from './coding/CodingAnalysisTools'
import { workspaceKernelTools } from './workspace/WorkspaceKernelTools'
import { codingExecuteTools } from './coding/CodingExecuteTools'
import { codingGitTools } from './coding/CodingGitTools'
import { codingFileInspectTools } from './coding/CodingFileInspectTools'
import { codingProjectInspectTools } from './coding/CodingProjectInspectTools'
import { codingSessionEditLogTools } from './coding/CodingSessionEditLogTools'
import { ideRefactorTools } from './coding/IdeRefactorTools'

/**
 * Workspace inspect tools.
 *
 * All file reads go through the @velaros/workspace kernel.
 * Code analysis (symbols, references, imports) uses kernel tools directly.
 * Convenience wrappers (read_file, list_files, search_in_files) are kept
 * for prompt compatibility but internally delegate to the kernel.
 */
export const workspaceInspectTools = {
  // File and directory listing/reading (backed by kernel)
  list_files: codingFileInspectTools.list_files,
  find_files: codingFileInspectTools.find_files,
  read_file: codingFileInspectTools.read_file,
  read_files: codingFileInspectTools.read_files,
  search_in_files: codingFileInspectTools.search_in_files,
  // Convenience analysis tools (backed by kernel)
  find_unused_exports: codingAnalysisTools.find_unused_exports,
  read_symbol: codingAnalysisTools.read_symbol,
  // Project info
  get_project_info: codingProjectInspectTools.get_project_info,
  get_session_edit_log: codingSessionEditLogTools.get_session_edit_log,
  // Git change review (no execute permission required)
  git_status: codingGitTools.git_status,
  git_diff: codingGitTools.git_diff,
  // @velaros/workspace kernel — native read/search/symbol/evidence tools
  velaros_workspace_status: workspaceKernelTools.velaros_workspace_status,
  velaros_workspace_read: workspaceKernelTools.velaros_workspace_read,
  velaros_workspace_search: workspaceKernelTools.velaros_workspace_search,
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
  // Project-level refactor (compose multiple kernel operations)
  move_file: ideRefactorTools.move_file,
  search_replace_in_files: ideRefactorTools.search_replace_in_files,
  rename_symbol: ideRefactorTools.rename_symbol,
}

/** Workspace execute tools: command execution and structured verification. */
export const workspaceExecuteTools = {
  run_command: codingExecuteTools.run_command,
  run_verification_plan: codingExecuteTools.run_verification_plan,
}
