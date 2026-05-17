import { isCommandToolName, isFileChangeToolName } from '@shared/constants/toolRendering'

/**
 * Visual category for compact tool rows / default tool renders (leading icon).
 * Driven by canonical tool ids from the backend catalog.
 */
export type ToolLeadingKind =
  | 'command'
  | 'file-change'
  | 'plan'
  | 'search'
  /** Read remote page / URL content (e.g. web_read). */
  | 'browse-remote'
  /** In-app browser automation + browser workspace tooling. */
  | 'browser'
  | 'memory'
  | 'knowledge'
  | 'git'
  | 'office-doc'
  | 'artifact'
  | 'widget'
  /** read_file, velaros_workspace_read, read_symbol, etc. */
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
  /** discover_projects、list_recent_projects */
  | 'project-catalog'
  /** get_project_info、get_project_context */
  | 'project-metadata'
  | 'generic'

const MEMORY_TOOL_NAMES = new Set<string>([
  'save_memory',
  'search_memories',
  'get_memory',
  'recall_memory',
  'browse_memory',
  'lookup_entity',
  'get_user_profile',
])

const KNOWLEDGE_TOOL_NAMES = new Set<string>([
  'get_knowledge_diagnostics',
  'sync_knowledge_workspace',
  'reindex_knowledge',
  'search_knowledge',
])

export function inferToolLeadingKind(toolName: string): ToolLeadingKind {
  const n = toolName.trim()
  const lower = n.toLowerCase()

  if (lower === 'update_plan' || lower === 'get_plan') {
    return 'plan'
  }

  if (isCommandToolName(lower)) {
    return 'command'
  }

  if (
    isFileChangeToolName(lower) ||
    lower === 'batch_edit' ||
    lower === 'replace_lines' ||
    lower === 'add_import' ||
    lower === 'write_file' ||
    lower === 'edit_file' ||
    lower === 'delete_file' ||
    lower === 'edit_symbol'
  ) {
    return 'file-change'
  }

  const workspaceTxnTools = ['velaros_workspace_validate', 'velaros_workspace_diff']

  if (workspaceTxnTools.includes(lower)) {
    return 'file-change'
  }

  if (
    lower === 'web_search' ||
    lower === 'global_search' ||
    lower === 'search_memories' ||
    lower === 'search_knowledge' ||
    lower === 'search_in_files' ||
    lower === 'find_files' ||
    lower === 'find_imports' ||
    lower === 'find_symbols' ||
    lower === 'find_unused_exports' ||
    lower === 'find_references' ||
    lower === 'find_importers' ||
    lower === 'list_exports' ||
    lower === 'analyze_symbol_impact' ||
    lower === 'list_files' ||
    lower === 'velaros_workspace_search' ||
    lower === 'velaros_workspace_list_files' ||
    lower === 'velaros_workspace_symbols'
  ) {
    return 'search'
  }

  if (lower === 'web_read') {
    return 'browse-remote'
  }

  if (
    lower.startsWith('browser_') ||
    lower === 'enter_browser_site' ||
    lower === 'leave_browser_site' ||
    lower === 'get_browser_site_context' ||
    lower === 'get_browser_workspace_manifest'
  ) {
    return 'browser'
  }

  if (MEMORY_TOOL_NAMES.has(lower)) {
    return 'memory'
  }

  if (KNOWLEDGE_TOOL_NAMES.has(lower)) {
    return 'knowledge'
  }

  if (lower.startsWith('git_') || lower === 'get_git_commits') {
    return 'git'
  }

  if (
    lower.startsWith('create_word') ||
    lower.startsWith('create_presentation') ||
    lower.startsWith('create_spreadsheet') ||
    lower.startsWith('convert_word') ||
    lower.startsWith('convert_pdf_to_word') ||
    lower.startsWith('create_latex') ||
    lower.startsWith('edit_pdf_document')
  ) {
    return 'office-doc'
  }

  if (lower === 'produce_artifact') {
    return 'artifact'
  }

  if (lower === 'show_widget' || lower === 'visualize_read_me') {
    return 'widget'
  }

  if (
    lower === 'read_file' ||
    lower === 'read_files' ||
    lower === 'read_any_file' ||
    lower === 'read_symbol' ||
    lower === 'velaros_workspace_read' ||
    lower === 'read_recent_logs'
  ) {
    return 'read-local'
  }

  if (lower === 'suggest_system_tool_install') {
    return 'install'
  }

  if (
    lower === 'velaros_workspace_resolve_target' ||
    lower === 'velaros_workspace_build_evidence'
  ) {
    return 'workspace-draft'
  }

  if (lower === 'infer_active_project') {
    return 'active-project-infer'
  }

  if (lower === 'summarize_current_dev_environment') {
    return 'dev-environment-summary'
  }

  if (lower === 'rescan_project_discovery') {
    return 'project-discovery-rescan'
  }

  if (lower === 'manage_workspace_roots') {
    return 'workspace-roots-manage'
  }

  if (lower === 'discover_projects' || lower === 'list_recent_projects') {
    return 'project-catalog'
  }

  if (lower === 'get_project_info' || lower === 'get_project_context') {
    return 'project-metadata'
  }

  if (
    lower === 'request_confirmation' ||
    lower === 'ask_user' ||
    lower.startsWith('get_system_') ||
    lower.startsWith('inspect_system') ||
    lower === 'inspect_self_iteration_target' ||
    lower === 'chat_with_self_iteration_target' ||
    lower === 'start_self_iteration_target' ||
    lower === 'stop_self_iteration_target' ||
    lower === 'diagnose_self_iteration_target' ||
    lower.startsWith('diagnose_dev_runtime') ||
    lower === 'get_system_metrics' ||
    lower === 'run_verification_plan' ||
    lower === 'open_path' ||
    lower === 'reveal_path' ||
    lower === 'open_application' ||
    lower === 'refresh_shell_environment' ||
    lower === 'list_background_tasks' ||
    lower === 'associate_processes_with_projects' ||
    lower === 'list_open_ports' ||
    lower === 'analyze_symbol_impact' ||
    lower === 'get_session_edit_log' ||
    lower === 'velaros_workspace_status'
  ) {
    return 'system-tools'
  }

  if (
    lower === 'enable_tool_categories' ||
    lower === 'disable_tool_categories' ||
    lower === 'view_tool_map'
  ) {
    return 'widget'
  }

  return 'generic'
}
