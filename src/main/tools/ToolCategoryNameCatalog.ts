import type { ToolCategoryId } from '@shared/types'

const ToolCategoryToolNames: Record<ToolCategoryId, string[]> = {
  general: [
    'ask_user',
    'enable_tool_categories',
    'get_plan',
    'global_search',
    'list_tools',
    'open_url',
    'request_confirmation',
    'update_plan',
  ],
  browser: [
    'browser_capture_screenshot',
    'browser_inspect_page',
    'browser_list_files',
    'browser_read_file',
    'browser_write_file',
    'enter_browser_site',
    'get_browser_site_context',
    'leave_browser_site',
  ],
  memory: [
    'get_memory',
    'save_memory',
    'search_memories',
  ],
  knowledge: [
    'get_knowledge_diagnostics',
    'reindex_knowledge',
    'search_knowledge',
    'sync_knowledge_workspace',
  ],
  'system-control': [
    'associate_processes_with_projects',
    'diagnose_dev_runtime',
    'discover_projects',
    'get_project_context',
    'get_system_metrics',
    'get_system_overview',
    'infer_active_project',
    'inspect_system_environment',
    'list_background_tasks',
    'list_open_ports',
    'list_processes',
    'list_recent_projects',
    'manage_workspace_roots',
    'open_application',
    'open_path',
    'read_recent_logs',
    'refresh_shell_environment',
    'rescan_project_discovery',
    'reveal_path',
    'run_system_command',
    'summarize_current_dev_environment',
  ],
  'workspace-inspect': [
    'analyze_change_impact',
    'find_files',
    'find_importers',
    'find_imports',
    'find_references',
    'find_symbols',
    'get_project_info',
    'git_diff',
    'git_status',
    'list_changed_files',
    'list_exports',
    'list_files',
    'read_changed_files',
    'read_file',
    'read_files',
    'search_in_files',
    'suggest_verification',
  ],
  'workspace-edit': [
    'apply_patch',
    'delete_file',
    'move_file',
    'replace_in_file',
    'write_file',
  ],
  'workspace-execute': [
    'run_command',
    'run_verification_plan',
  ],
}

const ToolCategoryByName = new Map<string, ToolCategoryId>()
Object.entries(ToolCategoryToolNames).forEach(([categoryId, toolNames]) => {
  toolNames.forEach((toolName) => {
    ToolCategoryByName.set(toolName, categoryId as ToolCategoryId)
  })
})

function getToolCategoryId(toolName: string): ToolCategoryId {
  const categoryId = ToolCategoryByName.get(toolName)
  if (!categoryId) {
    throw new Error(`Missing tool category mapping for "${toolName}"`)
  }

  return categoryId
}

function getToolNamesForCategories(categories: ToolCategoryId[]): string[] {
  const toolNames = new Set<string>()

  categories.forEach((categoryId) => {
    ToolCategoryToolNames[categoryId].forEach((toolName) => {
      toolNames.add(toolName)
    })
  })

  return [...toolNames]
}

export {
  getToolCategoryId,
  getToolNamesForCategories,
  ToolCategoryToolNames,
}
