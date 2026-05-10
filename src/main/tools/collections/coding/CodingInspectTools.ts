import { codingCodeGraphTools } from './CodingCodeGraphTools'
import { codingFileInspectTools } from './CodingFileInspectTools'
import { codingProjectInspectTools } from './CodingProjectInspectTools'
import { codingSymbolImpactTools } from './CodingSymbolImpactTools'
import { codingSessionEditLogTools } from './CodingSessionEditLogTools'

/** workspace-inspect 类别的聚合出口，组合文件、代码图谱和项目检查工具。 */
const codingInspectTools = {
  /** 文件/内容检查。 */
  list_files: codingFileInspectTools.list_files,
  find_files: codingFileInspectTools.find_files,
  /** 符号和依赖关系检查。 */
  find_symbols: codingCodeGraphTools.find_symbols,
  list_exports: codingCodeGraphTools.list_exports,
  find_imports: codingCodeGraphTools.find_imports,
  /** 项目信息与影响/验证建议。 */
  get_project_info: codingProjectInspectTools.get_project_info,
  analyze_change_impact: codingProjectInspectTools.analyze_change_impact,
  read_file: codingFileInspectTools.read_file,
  suggest_verification: codingProjectInspectTools.suggest_verification,
  read_files: codingFileInspectTools.read_files,
  find_references: codingCodeGraphTools.find_references,
  find_importers: codingCodeGraphTools.find_importers,
  search_in_files: codingFileInspectTools.search_in_files,
  /** P2：符号影响分析（声明+引用+importer 一次返回）。 */
  analyze_symbol_impact: codingSymbolImpactTools.analyze_symbol_impact,
  /** P1-B：本 agent run 内文件变更日志。 */
  get_session_edit_log: codingSessionEditLogTools.get_session_edit_log,
}

export { codingInspectTools }
