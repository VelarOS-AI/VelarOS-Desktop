import { codingEditTools } from './coding/CodingEditTools'
import { codingExecuteTools } from './coding/CodingExecuteTools'
import { codingGitTools } from './coding/CodingGitTools'
import { codingInspectTools } from './coding/CodingInspectTools'

export const workspaceInspectTools = {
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
  find_references: codingInspectTools.find_references,
  find_importers: codingInspectTools.find_importers,
  search_in_files: codingInspectTools.search_in_files,
  git_status: codingGitTools.git_status,
  list_changed_files: codingGitTools.list_changed_files,
  git_diff: codingGitTools.git_diff,
}

export const workspaceEditTools = {
  write_file: codingEditTools.write_file,
  edit_file: codingEditTools.edit_file,
  delete_file: codingEditTools.delete_file,
  move_file: codingEditTools.move_file,
  apply_patch: codingEditTools.apply_patch,
}

export const workspaceExecuteTools = {
  run_command: codingExecuteTools.run_command,
  run_verification_plan: codingExecuteTools.run_verification_plan,
}
