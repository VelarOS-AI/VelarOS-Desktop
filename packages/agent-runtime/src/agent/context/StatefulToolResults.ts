const StatefulToolResultNames = new Set([
  'workspace_roots',
  'workspace_add_root',
  'workspace_switch_root',
])

function isStatefulToolResultName(toolName: string): boolean {
  return StatefulToolResultNames.has(toolName)
}

export { isStatefulToolResultName }
