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

/** Catalog leaves: domain-specific surfaces, not thin compositions of a single foundation primitive. */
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
  {
    id: 'session-sticky-dock',
    name: 'Session Sticky Dock',
    domain: 'Chat Conversation',
    status: 'active',
    source: 'components/business/session',
    publicImport: '@components/business/session',
    usage: '用于在对话顶部固定一组可插入的会话级业务卡片，并支持整体折叠。',
    avoid: '不要把 dock 绑定到某一种卡片；通过 item view model 传入可插入的卡片内容。',
  },
]
