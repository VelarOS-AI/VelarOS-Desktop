import { structureToolDescriptionsForCategory } from '../../ToolDescription'

import { codingAnalysisTools } from './Analysis.tool'
import { codeIntelligenceTools } from './CodeIntelligence.tool'
import { codingSessionEditLogTools } from './EditLog.tool'
import { codingExecuteTools } from './Execute.tool'
import { codingGitTools } from './Git.tool'
import { workspaceKernelTools } from './Kernel.tool'
import { wsTool } from './KernelToolShared'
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
  [wsTool.status]: workspaceKernelTools[wsTool.status],
  [wsTool.read]: workspaceKernelTools[wsTool.read],
  [wsTool.stat]: workspaceKernelTools[wsTool.stat],
  [wsTool.search]: workspaceKernelTools[wsTool.search],
  [wsTool.listFiles]: workspaceKernelTools[wsTool.listFiles],
  [wsTool.symbols]: workspaceKernelTools[wsTool.symbols],
  [wsTool.resolveTarget]: workspaceKernelTools[wsTool.resolveTarget],
  [wsTool.buildEvidence]: workspaceKernelTools[wsTool.buildEvidence],
  [wsTool.diff]: workspaceKernelTools[wsTool.diff],
}

export const workspaceInspectTools = structureToolDescriptionsForCategory(
  rawWorkspaceInspectTools,
  'workspace-inspect'
)

/**
 * 代码智能工具 —— 基于 CodeGraph 的深度图谱能力。
 *
 * 边界：单独成类（category: code-intelligence），仅在 Workbench AI 场景启用；
 * 聊天页不暴露这些工具，且即便被显式启用，Service.resolveProvider 也会因项目
 * 未经 Workbench 激活而拒绝，从而保证聊天页不依赖、不启动 CodeGraph 后端。
 */
export const codeIntelligenceWorkspaceTools = structureToolDescriptionsForCategory(
  codeIntelligenceTools,
  'code-intelligence'
)

/**
 * 工作区编辑工具 —— 基于内核事务模型的写入路径。
 */
const rawWorkspaceEditTools = {
  [wsTool.prepareEdit]: workspaceKernelTools[wsTool.prepareEdit],
  [wsTool.amendEdit]: workspaceKernelTools[wsTool.amendEdit],
  [wsTool.commitEdit]: workspaceKernelTools[wsTool.commitEdit],
  [wsTool.applyEdit]: workspaceKernelTools[wsTool.applyEdit],
  [wsTool.validate]: workspaceKernelTools[wsTool.validate],
  [wsTool.rollback]: workspaceKernelTools[wsTool.rollback],
  [wsTool.runBatch]: workspaceKernelTools[wsTool.runBatch],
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
