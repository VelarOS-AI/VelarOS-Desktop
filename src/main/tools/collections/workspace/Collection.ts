import { structureToolDescriptionsForCategory } from '../../ToolDescription'

import { codingAnalysisTools } from './Analysis.tool'
import { codingSessionEditLogTools } from './EditLog.tool'
import { codingExecuteTools } from './Execute.tool'
import { codingGitTools } from './Git.tool'
import { workspaceKernelTools } from './Kernel.tool'
import { codingLanguageNavigationTools } from './LanguageNavigation.tool'
import { codingProjectInspectTools } from './ProjectInspect.tool'
import { ideRefactorTools } from './Refactor.tool'

/**
 * 工作区巡检工具 —— 内核导航。
 *
 * 选型（模型务必区分语义）：
 * - 读文件：必须带上界。
 * - 正文搜索：只在文件正文里搜字面量/正则（不能按文件夹名做路径发现）。
 * - 路径列出与发现：列目录或按文件名/路径片段/glob 匹配。
 * - 系统全局搜索：可选全盘搜索，依赖 rootPath + maxDepth；在已挂载仓库内优先用路径发现能力。
 *
 * 不再注册旧别名（read_file、list_files 等）。
 */
const rawWorkspaceInspectTools = {
  analyze_symbol_impact: codingLanguageNavigationTools.analyze_symbol_impact,
  find_importers: codingLanguageNavigationTools.find_importers,
  find_imports: codingLanguageNavigationTools.find_imports,
  find_references: codingLanguageNavigationTools.find_references,
  find_symbols: codingLanguageNavigationTools.find_symbols,
  find_unused_exports: codingAnalysisTools.find_unused_exports,
  list_exports: codingLanguageNavigationTools.list_exports,
  read_symbol: codingAnalysisTools.read_symbol,
  get_project_info: codingProjectInspectTools.get_project_info,
  get_session_edit_log: codingSessionEditLogTools.get_session_edit_log,
  git_status: codingGitTools.git_status,
  git_diff: codingGitTools.git_diff,
  velaros_workspace_status: workspaceKernelTools.velaros_workspace_status,
  velaros_workspace_read: workspaceKernelTools.velaros_workspace_read,
  velaros_workspace_file_stat: workspaceKernelTools.velaros_workspace_file_stat,
  velaros_workspace_search: workspaceKernelTools.velaros_workspace_search,
  velaros_workspace_list_files: workspaceKernelTools.velaros_workspace_list_files,
  velaros_workspace_symbols: workspaceKernelTools.velaros_workspace_symbols,
  velaros_workspace_resolve_target: workspaceKernelTools.velaros_workspace_resolve_target,
  velaros_workspace_build_evidence: workspaceKernelTools.velaros_workspace_build_evidence,
  velaros_workspace_diff: workspaceKernelTools.velaros_workspace_diff,
}

export const workspaceInspectTools = structureToolDescriptionsForCategory(
  rawWorkspaceInspectTools,
  'workspace-inspect'
)

/**
 * 工作区编辑工具 —— 基于内核事务模型的写入路径。
 */
const rawWorkspaceEditTools = {
  velaros_workspace_prepare_edit: workspaceKernelTools.velaros_workspace_prepare_edit,
  velaros_workspace_amend_edit: workspaceKernelTools.velaros_workspace_amend_edit,
  velaros_workspace_commit_edit: workspaceKernelTools.velaros_workspace_commit_edit,
  velaros_workspace_apply_edit: workspaceKernelTools.velaros_workspace_apply_edit,
  velaros_workspace_validate: workspaceKernelTools.velaros_workspace_validate,
  velaros_workspace_rollback: workspaceKernelTools.velaros_workspace_rollback,
  velaros_workspace_run_batch: workspaceKernelTools.velaros_workspace_run_batch,
  move_file: ideRefactorTools.move_file,
  search_replace_in_files: ideRefactorTools.search_replace_in_files,
  rename_symbol: ideRefactorTools.rename_symbol,
}

export const workspaceEditTools = structureToolDescriptionsForCategory(
  rawWorkspaceEditTools,
  'workspace-edit'
)

/** 工作区执行工具：运行命令与结构化验证计划。 */
const rawWorkspaceExecuteTools = {
  velaros_workspace_run_command: codingExecuteTools.velaros_workspace_run_command,
  run_verification_plan: codingExecuteTools.run_verification_plan,
}

export const workspaceExecuteTools = structureToolDescriptionsForCategory(
  rawWorkspaceExecuteTools,
  'workspace-execute'
)
