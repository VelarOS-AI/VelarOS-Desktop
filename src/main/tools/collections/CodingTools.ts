import { codingEditTools } from './coding/CodingEditTools'
import { codingExecuteTools } from './coding/CodingExecuteTools'
import { codingGitTools } from './coding/CodingGitTools'
import { codingInspectTools } from './coding/CodingInspectTools'

/** 工作区只读检查工具：文件、符号、搜索、Git 状态和验证建议。 */
export const workspaceInspectTools = {
  /** 文件和项目结构检查。 */
  list_files: codingInspectTools.list_files,
  find_files: codingInspectTools.find_files,
  find_symbols: codingInspectTools.find_symbols,
  list_exports: codingInspectTools.list_exports,
  find_imports: codingInspectTools.find_imports,
  get_project_info: codingInspectTools.get_project_info,
  analyze_change_impact: codingInspectTools.analyze_change_impact,
  read_file: codingInspectTools.read_file,
  suggest_verification: codingInspectTools.suggest_verification,
  read_files: codingInspectTools.read_files,
  read_changed_files: codingGitTools.read_changed_files,
  /** 引用/导入关系和内容搜索。 */
  find_references: codingInspectTools.find_references,
  find_importers: codingInspectTools.find_importers,
  search_in_files: codingInspectTools.search_in_files,
  /** Git 状态和 diff 读取。 */
  git_status: codingGitTools.git_status,
  list_changed_files: codingGitTools.list_changed_files,
  git_diff: codingGitTools.git_diff,
}

/** 工作区修改工具：写入、删除、移动和补丁。 */
export const workspaceEditTools = {
  write_file: codingEditTools.write_file,
  edit_file: codingEditTools.edit_file,
  delete_file: codingEditTools.delete_file,
  move_file: codingEditTools.move_file,
  apply_patch: codingEditTools.apply_patch,
}

/** 工作区执行工具：命令运行和验证计划执行。 */
export const workspaceExecuteTools = {
  run_command: codingExecuteTools.run_command,
  run_verification_plan: codingExecuteTools.run_verification_plan,
}
