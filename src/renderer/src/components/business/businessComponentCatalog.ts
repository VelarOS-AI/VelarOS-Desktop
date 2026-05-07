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

export const businessComponentCatalog: BusinessComponentCatalogEntry[] = [
  {
    id: 'workspace-session-control',
    name: 'Workspace Session Control',
    domain: 'Workspace',
    status: 'active',
    source: 'components/business/workspace',
    publicImport: '@/components/business/workspace',
    usage: 'Use when a surface needs to display, add or switch the workspace bound to a session.',
    avoid: 'Do not call preload from parent pages to rebuild workspace state already handled here.',
  },
  {
    id: 'workspace-git-commit-control',
    name: 'Workspace Git Commit Control',
    domain: 'Git',
    status: 'active',
    source: 'components/business/git',
    publicImport: '@/components/business/git',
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
    publicImport: '@/components/business/tool-result',
    usage:
      'Use for compact, grouped summaries of tool activity in chat, debug or workbench surfaces.',
    avoid: 'Do not pass raw ToolCallBlock payloads; map tool state into a stable view model first.',
  },
  {
    id: 'model-selection-control',
    name: 'Model Selection Control',
    domain: 'Model',
    status: 'active',
    source: 'components/business/model',
    publicImport: '@/components/business/model',
    usage: 'Use when a surface lets the user choose the runtime model for a conversation.',
    avoid:
      'Do not use for unrelated option sets such as team strategy; keep model persistence outside.',
  },
  {
    id: 'model-provider-config-card',
    name: 'Model Provider Config Card',
    domain: 'Model',
    status: 'active',
    source: 'components/business/model',
    publicImport: '@/components/business/model',
    usage:
      'Use when a settings or setup surface needs provider, API key validation and model selection in one card.',
    avoid:
      'Do not let this component fetch provider presets, persist chat config or call provider validation IPC directly.',
  },
  {
    id: 'model-settings-status-block',
    name: 'Model Settings Status Block',
    domain: 'Model',
    status: 'active',
    source: 'components/business/model',
    publicImport: '@/components/business/model',
    usage: 'Use when model settings need to show compatibility notes and save feedback.',
    avoid:
      'Do not let this component own persistence state, error normalization or provider compatibility policy.',
  },
  {
    id: 'team-model-matrix-card',
    name: 'Team Model Matrix Card',
    domain: 'Model',
    status: 'active',
    source: 'components/business/model',
    publicImport: '@/components/business/model',
    usage:
      'Use when a team-mode settings surface needs to tune worker provider, model routing and step limits by strategy.',
    avoid:
      'Do not make this component derive provider suggestions, mutate system config directly or own team strategy persistence.',
  },
  {
    id: 'skill-management-panel',
    name: 'Skill Management Panel',
    domain: 'Skill',
    status: 'active',
    source: 'components/business/skill',
    publicImport: '@/components/business/skill',
    usage: 'Use when a settings or setup surface needs a skill list and editable skill draft.',
    avoid:
      'Do not let this component validate skill content, persist skill config or normalize IPC errors.',
  },
  {
    id: 'tool-catalog-panel',
    name: 'Tool Catalog Panel',
    domain: 'Tool',
    status: 'active',
    source: 'components/business/tool',
    publicImport: '@/components/business/tool',
    usage: 'Use when a settings or setup surface needs grouped tool permission toggles.',
    avoid:
      'Do not let this component fetch tool overview, localize raw tool metadata or persist enabled state.',
  },
  {
    id: 'project-discovery-roots-panel',
    name: 'Project Discovery Roots Panel',
    domain: 'System',
    status: 'active',
    source: 'components/business/system',
    publicImport: '@/components/business/system',
    usage: 'Use when a settings surface needs to display and edit project discovery scan roots.',
    avoid:
      'Do not let this component pick directories, dedupe paths, persist system config or normalize IPC errors.',
  },
  {
    id: 'default-editor-select-row',
    name: 'Default Editor Select Row',
    domain: 'System',
    status: 'active',
    source: 'components/business/system',
    publicImport: '@/components/business/system',
    usage: 'Use when a settings surface lets users choose the detected editor app.',
    avoid:
      'Do not let this component discover editors, persist defaults or call preload APIs directly.',
  },
  {
    id: 'system-prompt-append-field',
    name: 'System Prompt Append Field',
    domain: 'System',
    status: 'active',
    source: 'components/business/system',
    publicImport: '@/components/business/system',
    usage:
      'Use when a settings surface lets users append custom instructions to the system prompt.',
    avoid: 'Do not let this component own chat config persistence or prompt policy decisions.',
  },
  {
    id: 'permission-toggle-card',
    name: 'Permission Toggle Card',
    domain: 'System',
    status: 'active',
    source: 'components/business/system',
    publicImport: '@/components/business/system',
    usage: 'Use when a settings surface needs grouped permission or debug preference toggles.',
    avoid:
      'Do not let this component own permission persistence, preload calls or policy defaults.',
  },
  {
    id: 'memory-record-list',
    name: 'Memory Record List',
    domain: 'Memory',
    status: 'active',
    source: 'components/business/memory',
    publicImport: '@/components/business/memory',
    usage: 'Use for selectable memory result lists built from localized memory view models.',
    avoid: 'Do not pass raw preload result objects or own edit/archive/delete side effects here.',
  },
  {
    id: 'memory-overview-panel',
    name: 'Memory Overview Panel',
    domain: 'Memory',
    status: 'active',
    source: 'components/business/memory',
    publicImport: '@/components/business/memory',
    usage: 'Use for memory search, filters, action toolbar and summary metrics.',
    avoid: 'Do not let this component own memory query state, indexing actions or persistence.',
  },
  {
    id: 'memory-record-detail',
    name: 'Memory Record Detail',
    domain: 'Memory',
    status: 'active',
    source: 'components/business/memory',
    publicImport: '@/components/business/memory',
    usage:
      'Use for memory detail panes composed from localized sections, tags and action view models.',
    avoid: 'Do not let this component own memory mutation, indexing or delete side effects.',
  },
  {
    id: 'tool-result-live-renderers',
    name: 'Tool Result Live Renderers',
    domain: 'Tool result',
    status: 'candidate',
    source: 'components/debug/toolRenders',
    publicImport: '@/components/business/tool-result',
    usage: 'Promote stable renderers that are user-facing outside debug panes.',
    avoid: 'Do not leak debug-only event shapes into normal conversation UI.',
  },
]
