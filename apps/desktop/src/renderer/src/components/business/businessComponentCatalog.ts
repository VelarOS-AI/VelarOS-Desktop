export type BusinessComponentStatus = 'active' | 'candidate' | 'planned'

export interface BusinessComponentCatalogEntry {
  id: string
  name: string
  domain: string
  status: BusinessComponentStatus
  source: string
  publicImport: string
  usage: string
  avoid: string
}

/** 目录叶子项是领域专用表面，不是单个基础组件的薄封装。 */
export const businessComponentCatalog: BusinessComponentCatalogEntry[] = [
  {
    id: 'workspace-session-control',
    name: 'Workspace Session Control',
    domain: 'Workspace',
    status: 'active',
    source: 'components/business/workspace',
    publicImport: '@components/business/workspace',
    usage: 'Use when a surface needs to display, add or switch the workspace bound to a session.',
    avoid: 'Do not call preload from parent pages to rebuild workspace state already handled here.',
  },
  {
    id: 'workspace-git-commit-control',
    name: 'Workspace Git Commit Control',
    domain: 'Git',
    status: 'active',
    source: 'components/business/git',
    publicImport: '@components/business/git',
    usage:
      'Use when a chat or workbench surface needs the shared Git branch, commit and sync affordance.',
    avoid: 'Do not duplicate Git summary fetching or commit behavior inside feature panels.',
  },
  {
    id: 'tool-result-summary-list',
    name: 'Tool Result Summary List',
    domain: 'Tool result',
    status: 'active',
    source: 'components/business/tool-result',
    publicImport: '@components/business/tool-result',
    usage:
      'Use for compact, grouped summaries of tool activity in chat, debug or workbench surfaces.',
    avoid: 'Do not pass raw ToolCallBlock payloads; map tool state into a stable view model first.',
  },
  {
    id: 'tool-result-live-renderers',
    name: 'Tool Result Live Renderers',
    domain: 'Tool result',
    status: 'candidate',
    source: 'components/debug/toolRenders',
    publicImport: '@components/business/tool-result',
    usage: 'Promote stable renderers that are user-facing outside debug panes.',
    avoid: 'Do not leak debug-only event shapes into normal conversation UI.',
  },
]

// SessionStickyDock / ChatInteractionNotice 已作为通用组件迁入 @velaros/ui（product 面），
// 不再是 components/business 领域叶子项；组件库图鉴条目见 registry/entries/business/。
