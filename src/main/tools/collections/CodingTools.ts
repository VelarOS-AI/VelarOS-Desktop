import { codeEditTools } from './CodeEditTools'
import { codingAdvancedEditTools } from './coding/CodingAdvancedEditTools'
import { codingEditTools } from './coding/CodingEditTools'
import { codingExecuteTools } from './coding/CodingExecuteTools'
import { codingGitTools } from './coding/CodingGitTools'
import { codingInspectTools } from './coding/CodingInspectTools'
import { ideRefactorTools } from './coding/IdeRefactorTools'

/** 工作区只读检查工具：文件、符号、搜索、代码分析和变更回顾。 */
export const workspaceInspectTools = {
  /** 文件和目录结构。 */
  list_files: codingInspectTools.list_files,
  find_files: codingInspectTools.find_files,
  /** 内容读取和搜索。 */
  read_file: codingInspectTools.read_file,
  read_files: codingInspectTools.read_files,
  search_in_files: codingInspectTools.search_in_files,
  /** 符号级读取（配合 edit_symbol 使用）。 */
  read_symbol: codeEditTools.read_symbol,
  /** 代码关系图谱。 */
  find_symbols: codingInspectTools.find_symbols,
  find_references: codingInspectTools.find_references,
  find_importers: codingInspectTools.find_importers,
  list_exports: codingInspectTools.list_exports,
  find_imports: codingInspectTools.find_imports,
  /** 符号影响分析（声明 + 引用 + importer 一次返回）。 */
  analyze_symbol_impact: codingInspectTools.analyze_symbol_impact,
  /** 项目信息与本次 run 变更日志。 */
  get_project_info: codingInspectTools.get_project_info,
  get_session_edit_log: codingInspectTools.get_session_edit_log,
  /** 变更回顾：无需 execute 权限即可查看状态和 diff。 */
  git_status: codingGitTools.git_status,
  git_diff: codingGitTools.git_diff,
}

/** 工作区修改工具：写入、删除、移动、批量编辑和全项目重构。 */
export const workspaceEditTools = {
  /** 主力编辑：精确文本替换、符号级替换、行号替换。 */
  edit_file: codingEditTools.edit_file,
  edit_symbol: codeEditTools.edit_symbol,
  replace_lines: codingAdvancedEditTools.replace_lines,
  /** 文件级操作。 */
  write_file: codingEditTools.write_file,
  delete_file: codingEditTools.delete_file,
  move_file: ideRefactorTools.move_file,
  /** 多文件与 import 管理。 */
  batch_edit: codingAdvancedEditTools.batch_edit,
  add_import: codingAdvancedEditTools.add_import,
  /** 全项目重构。 */
  search_replace_in_files: ideRefactorTools.search_replace_in_files,
  rename_symbol: ideRefactorTools.rename_symbol,
}

/** 工作区执行工具：统一命令执行和结构化验证。 */
export const workspaceExecuteTools = {
  run_command: codingExecuteTools.run_command,
  run_verification_plan: codingExecuteTools.run_verification_plan,
}
