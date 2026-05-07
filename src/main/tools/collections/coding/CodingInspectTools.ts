import { codingCodeGraphTools } from './CodingCodeGraphTools'
import { codingFileInspectTools } from './CodingFileInspectTools'
import { codingProjectInspectTools } from './CodingProjectInspectTools'

const codingInspectTools = {
  list_files: codingFileInspectTools.list_files,
  find_files: codingFileInspectTools.find_files,
  find_symbols: codingCodeGraphTools.find_symbols,
  list_exports: codingCodeGraphTools.list_exports,
  find_imports: codingCodeGraphTools.find_imports,
  get_project_info: codingProjectInspectTools.get_project_info,
  analyze_change_impact: codingProjectInspectTools.analyze_change_impact,
  read_file: codingFileInspectTools.read_file,
  suggest_verification: codingProjectInspectTools.suggest_verification,
  read_files: codingFileInspectTools.read_files,
  find_references: codingCodeGraphTools.find_references,
  find_importers: codingCodeGraphTools.find_importers,
  search_in_files: codingFileInspectTools.search_in_files,
}

export { codingInspectTools }
