import { codingAdvancedEditTools } from './coding/CodingAdvancedEditTools'
import { codingAnalysisTools } from './coding/CodingAnalysisTools'
import { codeEditTools } from './CodeEditTools'
import { codingEditTools } from './coding/CodingEditTools'
import { codingExecuteTools } from './coding/CodingExecuteTools'
import { codingGitTools } from './coding/CodingGitTools'
import { codingInspectTools } from './coding/CodingInspectTools'
import { ideRefactorTools } from './coding/IdeRefactorTools'

/** 工作区只读检查工具：文件、符号、搜索、代码分析、Git 状态和验证建议。 */
export const workspaceInspectTools = {
  /** 代码分析：死代码检测、导出覆盖率。 */
  find_unused_exports: codingAnalysisTools.find_unused_exports,
  /** 文件和项目结构检查。 */
  list_files: codingInspectTools.list_files,
  find_files: codingInspectTools.find_files,
  find_symbols: codingInspectTools.find_symbols,
  list_exports: codingInspectTools.list_exports,
  find_imports: codingInspectTools.find_imports,
  get_project_info: codingInspectTools.get_project_info,
  analyze_change_impact: codingInspectTools.analyze_change_impact,
  suggest_verification: codingInspectTools.suggest_verification,
  /** 内容读取和搜索。 */
  read_file: codingInspectTools.read_file,
  read_files: codingInspectTools.read_files,
  search_in_files: codingInspectTools.search_in_files,
  /** 符号级精确读取（配合 edit_symbol 使用）。 */
  read_symbol: codeEditTools.read_symbol,
  /** 代码关系图谱。 */
  find_references: codingInspectTools.find_references,
  find_importers: codingInspectTools.find_importers,
  /** P2：符号影响分析。 */
  analyze_symbol_impact: codingInspectTools.analyze_symbol_impact,
  /** P1-B：本 agent run 文件变更日志。 */
  get_session_edit_log: codingInspectTools.get_session_edit_log,
  /** Git 检查。 */
  read_changed_files: codingGitTools.read_changed_files,
  git_status: codingGitTools.git_status,
  list_changed_files: codingGitTools.list_changed_files,
  git_diff: codingGitTools.git_diff,
}

/** 工作区修改工具：写入、删除、移动、补丁、批量编辑和 IDE 级重构。 */
export const workspaceEditTools = {
  /** 高级编辑：多文件原子批量编辑、行号替换、智能插入、import 管理。 */
  batch_edit: codingAdvancedEditTools.batch_edit,
  replace_lines: codingAdvancedEditTools.replace_lines,
  insert_code_at: codingAdvancedEditTools.insert_code_at,
  add_import: codingAdvancedEditTools.add_import,
  /** IDE 级重构：全项目搜索替换、符号重命名、移动文件并自动更新导入。 */
  search_replace_in_files: ideRefactorTools.search_replace_in_files,
  rename_symbol: ideRefactorTools.rename_symbol,
  move_file_update_imports: ideRefactorTools.move_file_update_imports,
  /** 语义编辑：按符号名替换整个函数/类，模糊容错替换。 */
  edit_symbol: codeEditTools.edit_symbol,
  fuzzy_patch: codeEditTools.fuzzy_patch,
  /** 基础文件操作。 */
  write_file: codingEditTools.write_file,
  edit_file: codingEditTools.edit_file,
  delete_file: codingEditTools.delete_file,
  move_file: codingEditTools.move_file,
  apply_patch: codingEditTools.apply_patch,
}

/** 工作区执行工具：运行 shell 命令和验证计划。 */
export const workspaceExecuteTools = {
  run_command: codingExecuteTools.run_command,
  run_verification_plan: codingExecuteTools.run_verification_plan,
}
