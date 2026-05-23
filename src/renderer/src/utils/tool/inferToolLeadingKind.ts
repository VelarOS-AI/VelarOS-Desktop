import { isCommandToolName, isFileChangeToolName } from '@shared/constants/toolRendering'

/**
 * 紧凑工具行 / 默认工具渲染主图标的视觉分类。
 * 由后端工具目录中的规范 tool id 驱动。
 */
export type ToolLeadingKind =
  | 'command'
  | 'file-change'
  | 'plan'
  | 'search'
  /** 读取远端页面 / URL 内容（如 web_read）。 */
  | 'browse-remote'
  /** 应用内浏览器自动化与工作区浏览器类工具。 */
  | 'browser'
  | 'memory'
  | 'knowledge'
  | 'git'
  | 'office-doc'
  | 'artifact'
  | 'widget'
  /** 本地读取：read_file、velaros_workspace_read、read_symbol 等。 */
  | 'read-local'
  | 'install'
  | 'system-tools'
  | 'workspace-draft'
  /** infer_active_project */
  | 'active-project-infer'
  /** summarize_current_dev_environment */
  | 'dev-environment-summary'
  /** rescan_project_discovery */
  | 'project-discovery-rescan'
  /** manage_workspace_roots */
  | 'workspace-roots-manage'
  /** 项目目录类工具：discover_projects、list_recent_projects 等。 */
  | 'project-catalog'
  /** 项目元数据类工具：get_project_info、get_project_context 等。 */
  | 'project-metadata'
  | 'generic'

type ToolLeadingKindEntry = readonly [toolName: string, kind: ToolLeadingKind]

const EXACT_TOOL_LEADING_KIND_ENTRIES: readonly ToolLeadingKindEntry[] = [
  ['update_plan', 'plan'],
  ['get_plan', 'plan'],

  ['batch_edit', 'file-change'],
  ['replace_lines', 'file-change'],
  ['add_import', 'file-change'],
  ['write_file', 'file-change'],
  ['edit_file', 'file-change'],
  ['delete_file', 'file-change'],
  ['edit_symbol', 'file-change'],
  ['velaros_workspace_validate', 'file-change'],
  ['velaros_workspace_diff', 'file-change'],

  ['web_search', 'search'],
  ['global_search', 'search'],
  ['search_memories', 'search'],
  ['search_knowledge', 'search'],
  ['search_in_files', 'search'],
  ['find_files', 'search'],
  ['find_imports', 'search'],
  ['find_symbols', 'search'],
  ['find_unused_exports', 'search'],
  ['find_references', 'search'],
  ['find_importers', 'search'],
  ['list_exports', 'search'],
  ['analyze_symbol_impact', 'search'],
  ['list_files', 'search'],
  ['velaros_workspace_search', 'search'],
  ['velaros_workspace_list_files', 'search'],
  ['velaros_workspace_symbols', 'search'],

  ['web_read', 'browse-remote'],

  ['enter_browser_site', 'browser'],
  ['leave_browser_site', 'browser'],
  ['get_browser_site_context', 'browser'],
  ['get_browser_workspace_manifest', 'browser'],

  ['save_memory', 'memory'],
  ['get_memory', 'memory'],
  ['recall_memory', 'memory'],
  ['browse_memory', 'memory'],
  ['lookup_entity', 'memory'],
  ['get_user_profile', 'memory'],

  ['get_knowledge_diagnostics', 'knowledge'],
  ['sync_knowledge_workspace', 'knowledge'],

  ['get_git_commits', 'git'],

  ['produce_artifact', 'artifact'],

  ['show_widget', 'widget'],
  ['visualize_read_me', 'widget'],
  ['enable_tool_categories', 'widget'],
  ['disable_tool_categories', 'widget'],
  ['view_tool_map', 'widget'],

  ['read_file', 'read-local'],
  ['read_files', 'read-local'],
  ['read_any_file', 'read-local'],
  ['read_symbol', 'read-local'],
  ['velaros_workspace_read', 'read-local'],
  ['read_recent_logs', 'read-local'],

  ['suggest_system_tool_install', 'install'],

  ['velaros_workspace_resolve_target', 'workspace-draft'],
  ['velaros_workspace_build_evidence', 'workspace-draft'],

  ['infer_active_project', 'active-project-infer'],
  ['summarize_current_dev_environment', 'dev-environment-summary'],
  ['rescan_project_discovery', 'project-discovery-rescan'],
  ['manage_workspace_roots', 'workspace-roots-manage'],

  ['discover_projects', 'project-catalog'],
  ['list_recent_projects', 'project-catalog'],

  ['get_project_info', 'project-metadata'],
  ['get_project_context', 'project-metadata'],

  ['request_confirmation', 'system-tools'],
  ['show_user_action_cards', 'system-tools'],
  ['get_system_metrics', 'system-tools'],
  ['run_verification_plan', 'system-tools'],
  ['open_path', 'system-tools'],
  ['reveal_path', 'system-tools'],
  ['open_application', 'system-tools'],
  ['refresh_shell_environment', 'system-tools'],
  ['list_background_tasks', 'system-tools'],
  ['associate_processes_with_projects', 'system-tools'],
  ['list_open_ports', 'system-tools'],
  ['get_session_edit_log', 'system-tools'],
  ['velaros_workspace_status', 'system-tools'],
]

const PREFIX_TOOL_LEADING_KIND_ENTRIES: readonly ToolLeadingKindEntry[] = [
  ['browser_', 'browser'],
  ['git_', 'git'],
  ['create_word', 'office-doc'],
  ['create_presentation', 'office-doc'],
  ['create_spreadsheet', 'office-doc'],
  ['convert_word', 'office-doc'],
  ['convert_pdf_to_word', 'office-doc'],
  ['create_latex', 'office-doc'],
  ['edit_pdf_document', 'office-doc'],
  ['get_system_', 'system-tools'],
  ['inspect_system', 'system-tools'],
  ['diagnose_dev_runtime', 'system-tools'],
]

const EXACT_TOOL_LEADING_KINDS = new Map<string, ToolLeadingKind>(EXACT_TOOL_LEADING_KIND_ENTRIES)

function inferPrefixToolLeadingKind(toolName: string): Nullable<ToolLeadingKind> {
  for (const [prefix, kind] of PREFIX_TOOL_LEADING_KIND_ENTRIES) {
    if (toolName.startsWith(prefix)) {
      return kind
    }
  }

  return null
}

export function inferToolLeadingKind(toolName: string): ToolLeadingKind {
  const normalizedToolName = toolName.trim().toLowerCase()

  if (isCommandToolName(normalizedToolName)) {
    return 'command'
  }

  if (isFileChangeToolName(normalizedToolName)) {
    return 'file-change'
  }

  return (
    EXACT_TOOL_LEADING_KINDS.get(normalizedToolName) ??
    inferPrefixToolLeadingKind(normalizedToolName) ??
    'generic'
  )
}
