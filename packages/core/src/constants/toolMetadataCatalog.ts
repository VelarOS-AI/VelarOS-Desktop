import type {
  ChatPromptFeatureId,
  ToolActivityKind,
  ToolCategoryId,
  ToolExposurePolicy,
  ToolExposureProfileId,
  ToolExposureTier,
  ToolMetadata,
  ToolOrchestrationMetadata,
  ToolRenderKind,
} from '../types'

import { WorkspaceKernelToolNames } from './workspaceToolNames'

const wsTool = WorkspaceKernelToolNames

const ToolExposureTierRank: Record<ToolExposureTier, number> = {
  essential: 0,
  common: 1_000,
  situational: 2_000,
  specialized: 3_000,
  experimental: 4_000,
}

const AllExposureProfiles: ToolExposureProfileId[] = ['tiny', 'compact', 'balanced', 'expanded']
const CompactAndLargerExposureProfiles: ToolExposureProfileId[] = [
  'compact',
  'balanced',
  'expanded',
]
const BalancedAndLargerExposureProfiles: ToolExposureProfileId[] = ['balanced', 'expanded']
const ExpandedExposureProfiles: ToolExposureProfileId[] = ['expanded']

function residentToolExposure(
  rank: number,
  profiles: readonly ToolExposureProfileId[] = AllExposureProfiles
): ToolExposurePolicy {
  return {
    tier: 'essential',
    rank,
    profiles: Object.fromEntries(
      profiles.map((profile) => [profile, { expose: true, alwaysResident: true }])
    ),
  }
}

function toolSpaceMethodMetadata(rank: number, leadingKind: ToolRenderKind): ToolMetadata {
  return {
    exposure: {
      ...residentToolExposure(rank),
      alwaysResident: true,
    },
    render: { leadingKind },
  }
}

function hiddenToolSpaceMethodMetadata(rank: number, leadingKind: ToolRenderKind): ToolMetadata {
  return {
    exposure: {
      tier: 'experimental',
      rank,
      alwaysResident: false,
      profiles: Object.fromEntries(
        AllExposureProfiles.map((profile) => [profile, { expose: 'discoverable' as const }])
      ),
    },
    render: { leadingKind },
  }
}

const DefaultToolMetadataByCategory: Record<ToolCategoryId, ToolMetadata> = {
  general: { exposure: { tier: 'situational', rank: 700 } },
  workspace: { exposure: { tier: 'situational', rank: 300 } },
  'workspace-inspect': { exposure: { tier: 'situational', rank: 200 } },
  'workspace-edit': { exposure: { tier: 'situational', rank: 300 } },
  'workspace-execute': { exposure: { tier: 'situational', rank: 400 } },
  'code-intelligence': { exposure: { tier: 'situational', rank: 250 } },
  memory: { exposure: { tier: 'situational', rank: 600 } },
  knowledge: { exposure: { tier: 'situational', rank: 650 } },
  browser: {
    exposure: { tier: 'situational', rank: 700 },
    promptFeatureGate: 'browser',
  },
  web: { exposure: { tier: 'situational', rank: 750 } },
  office: { exposure: { tier: 'specialized', rank: 800 } },
  'system-control': { exposure: { tier: 'specialized', rank: 900 } },
}

function metadataEntry(toolName: string, metadata: ToolMetadata): readonly [string, ToolMetadata] {
  return [toolName, metadata] as const
}

function metadataEntries(
  toolNames: readonly string[],
  metadata: ToolMetadata
): Array<readonly [string, ToolMetadata]> {
  return toolNames.map((toolName) => metadataEntry(toolName, metadata))
}

const transactionWriteOrchestration = {
  transactionWrite: true,
} satisfies ToolOrchestrationMetadata

const nonTransactionalWorkspaceWriteOrchestration = {
  nonTransactionalWorkspaceWrite: true,
} satisfies ToolOrchestrationMetadata

const DefaultToolMetadataByName = Object.fromEntries([
  metadataEntry('tool_request', toolSpaceMethodMetadata(0, 'tool-request')),
  metadataEntry('tool_reflect', hiddenToolSpaceMethodMetadata(1, 'tool-reflect')),
  metadataEntry('tool_batch', toolSpaceMethodMetadata(1, 'tool-batch')),
  metadataEntry('tool_map', toolSpaceMethodMetadata(2, 'tool-map')),
  metadataEntry('tool_find', toolSpaceMethodMetadata(3, 'tool-find')),
  metadataEntry('tool_page', toolSpaceMethodMetadata(4, 'tool-page')),
  metadataEntry('tool_read', hiddenToolSpaceMethodMetadata(5, 'tool-read')),
  metadataEntry('tool_replace', toolSpaceMethodMetadata(6, 'tool-replace')),
  metadataEntry('show_user_action_cards', {
    exposure: residentToolExposure(10, CompactAndLargerExposureProfiles),
    render: {
      leadingKind: 'system-tools',
      activityKinds: ['user-input'],
      dedicatedRender: true,
    },
  }),
  metadataEntry('update_plan', {
    exposure: {
      tier: 'essential',
      rank: 20,
    },
    render: { leadingKind: 'plan', dedicatedRender: true },
  }),
  metadataEntry('get_plan', {
    exposure: {
      tier: 'essential',
      rank: 30,
    },
    render: { leadingKind: 'plan' },
  }),
  metadataEntry('list_active_directives', {
    exposure: {
      tier: 'essential',
      rank: 34,
    },
    render: { leadingKind: 'tool-catalog' },
  }),
  metadataEntry('upsert_active_directive', {
    exposure: {
      tier: 'essential',
      rank: 35,
    },
    render: { leadingKind: 'tool-catalog' },
  }),
  metadataEntry('archive_active_directive', {
    exposure: {
      tier: 'essential',
      rank: 36,
    },
    render: { leadingKind: 'tool-catalog' },
  }),
  metadataEntry('switch_run_profile', {
    exposure: residentToolExposure(40, CompactAndLargerExposureProfiles),
    render: { leadingKind: 'tool-catalog' },
  }),
  metadataEntry('run_command', {
    exposure: residentToolExposure(50, BalancedAndLargerExposureProfiles),
    render: {
      leadingKind: 'command',
      activityKinds: ['command'],
      dedicatedRender: true,
    },
  }),
  metadataEntry('velaros_workspace_run_command', {
    exposure: { tier: 'common', rank: 410 },
    render: {
      leadingKind: 'command',
      activityKinds: ['command'],
      dedicatedRender: true,
    },
  }),
  metadataEntry('run_verification_plan', {
    exposure: { tier: 'situational', rank: 430 },
    render: {
      leadingKind: 'system-tools',
      activityKinds: ['verification-command'],
    },
  }),
  metadataEntry('suggest_system_tool_install', {
    exposure: residentToolExposure(60, ExpandedExposureProfiles),
    render: { leadingKind: 'install', dedicatedRender: true },
  }),

  metadataEntry(wsTool.status, {
    exposure: { tier: 'common', rank: 110 },
    render: { leadingKind: 'system-tools' },
  }),
  metadataEntry(wsTool.read, {
    exposure: { tier: 'common', rank: 120 },
    render: { leadingKind: 'read-local' },
  }),
  metadataEntry(wsTool.stat, {
    exposure: { tier: 'common', rank: 125 },
    render: { leadingKind: 'read-local' },
  }),
  metadataEntry(wsTool.search, {
    exposure: { tier: 'common', rank: 130 },
    render: {
      leadingKind: 'search',
      activityKinds: ['search'],
    },
  }),
  metadataEntry(wsTool.listFiles, {
    exposure: { tier: 'common', rank: 140 },
    render: {
      leadingKind: 'search',
      activityKinds: ['search'],
    },
  }),
  metadataEntry(wsTool.diff, {
    exposure: { tier: 'common', rank: 150 },
    render: { leadingKind: 'edit-diff' },
  }),
  metadataEntry(wsTool.commitEdit, {
    exposure: { tier: 'common', rank: 210 },
    render: {
      leadingKind: 'edit-apply',
      activityKinds: ['file-change'],
      dedicatedRender: true,
    },
    orchestration: transactionWriteOrchestration,
  }),
  metadataEntry(wsTool.prepareEdit, {
    exposure: { tier: 'common', rank: 220 },
    render: { leadingKind: 'edit-preview', dedicatedRender: true },
    orchestration: transactionWriteOrchestration,
  }),
  metadataEntry(wsTool.applyEdit, {
    exposure: { tier: 'common', rank: 230 },
    render: {
      leadingKind: 'edit-apply',
      activityKinds: ['file-change'],
      dedicatedRender: true,
    },
    orchestration: transactionWriteOrchestration,
  }),
  metadataEntry(wsTool.validate, {
    exposure: { tier: 'common', rank: 240 },
    render: { leadingKind: 'edit-validate' },
  }),
  metadataEntry(wsTool.symbols, {
    exposure: { tier: 'situational', rank: 500 },
    render: {
      leadingKind: 'search',
      activityKinds: ['search'],
    },
  }),
  metadataEntry(wsTool.resolveTarget, {
    exposure: { tier: 'situational', rank: 510 },
    render: { leadingKind: 'target-resolve' },
  }),
  metadataEntry(wsTool.buildEvidence, {
    exposure: { tier: 'situational', rank: 520 },
    render: { leadingKind: 'evidence' },
  }),
  metadataEntry(wsTool.amendEdit, {
    exposure: { tier: 'situational', rank: 530 },
    render: { leadingKind: 'edit-preview', dedicatedRender: true },
    orchestration: transactionWriteOrchestration,
  }),
  metadataEntry(wsTool.rollback, {
    exposure: { tier: 'situational', rank: 540 },
    render: {
      leadingKind: 'edit-rollback',
      activityKinds: ['file-change'],
      dedicatedRender: true,
    },
    orchestration: transactionWriteOrchestration,
  }),
  metadataEntry(wsTool.runBatch, {
    exposure: { tier: 'specialized', rank: 700 },
    render: {
      leadingKind: 'batch-run',
      activityKinds: ['file-change'],
      dedicatedRender: true,
    },
    orchestration: {
      transactionWrite: true,
      disabledInOrchestrator: true,
    },
  }),

  metadataEntry('web_search', {
    render: {
      leadingKind: 'search',
      dedicatedRender: true,
    },
  }),
  metadataEntry('web_read', {
    render: {
      leadingKind: 'browse-remote',
      dedicatedRender: true,
    },
  }),
  metadataEntry('produce_artifact', {
    render: {
      leadingKind: 'artifact',
      dedicatedRender: true,
    },
  }),
  metadataEntry('get_git_commits', {
    categoryId: 'workspace-inspect',
    render: {
      leadingKind: 'git',
      dedicatedRender: true,
    },
  }),

  metadataEntry('global_search', {
    categoryId: 'workspace-inspect',
    render: {
      leadingKind: 'search',
      activityKinds: ['search'],
    },
  }),
  metadataEntry('git_diff', {
    render: {
      leadingKind: 'git',
      activityKinds: ['direct-file-read'],
    },
  }),
  metadataEntry('read_file', {
    render: {
      leadingKind: 'read-local',
      activityKinds: ['direct-file-read'],
    },
  }),
  metadataEntry('read_files', {
    render: {
      leadingKind: 'read-local',
      activityKinds: ['multi-file-read'],
    },
  }),
  metadataEntry('atomic_read', {
    render: {
      leadingKind: 'read-local',
      activityKinds: ['direct-file-read'],
    },
  }),
  metadataEntry('atomic_grep', {
    render: {
      leadingKind: 'search',
      activityKinds: ['search'],
    },
  }),
  metadataEntry('atomic_list_dir', {
    render: { leadingKind: 'search' },
  }),
  metadataEntry('atomic_edit', {
    render: {
      leadingKind: 'file-change',
      activityKinds: ['file-change'],
    },
  }),
  metadataEntry('atomic_write', {
    render: {
      leadingKind: 'file-change',
      activityKinds: ['file-change'],
    },
  }),
  metadataEntry('read_symbol', {
    render: { leadingKind: 'read-local' },
  }),
  metadataEntry('read_recent_logs', {
    render: { leadingKind: 'read-local' },
  }),

  metadataEntry('move_file', {
    render: {
      leadingKind: 'file-move',
      activityKinds: ['file-change', 'file-move'],
      dedicatedRender: true,
    },
    orchestration: nonTransactionalWorkspaceWriteOrchestration,
  }),
  ...metadataEntries(['search_replace_in_files', 'rename_symbol'], {
    render: {
      leadingKind: 'refactor',
      activityKinds: ['file-change'],
      dedicatedRender: true,
    },
    orchestration: nonTransactionalWorkspaceWriteOrchestration,
  }),
  ...metadataEntries(
    ['write_file', 'edit_file', 'delete_file', 'edit_symbol', 'replace_lines', 'add_import'],
    {
      render: { leadingKind: 'file-change' },
      orchestration: nonTransactionalWorkspaceWriteOrchestration,
    }
  ),

  ...metadataEntries(
    [
      'analyze_symbol_impact',
      'find_files',
      'find_imports',
      'find_symbols',
      'find_references',
      'find_importers',
      'list_exports',
      'search_in_files',
      'search_memories',
      'search_knowledge',
      'list_files',
    ],
    {
      render: {
        leadingKind: 'search',
        activityKinds: ['search'],
      },
    }
  ),
  metadataEntry('browse_memory', {
    render: {
      leadingKind: 'memory',
      dedicatedRender: true,
    },
  }),
  ...metadataEntries(['recall_memory', 'lookup_entity', 'get_user_profile'], {
    render: {
      leadingKind: 'memory',
      dedicatedRender: true,
    },
  }),
  metadataEntry('save_memory', {
    render: { leadingKind: 'memory' },
  }),
  metadataEntry('get_memory', {
    render: { leadingKind: 'memory' },
  }),
  ...metadataEntries(['get_knowledge_diagnostics', 'sync_knowledge_workspace'], {
    render: { leadingKind: 'knowledge' },
  }),

  ...metadataEntries(
    [
      'enter_browser_site',
      'leave_browser_site',
      'get_browser_site_context',
      'get_browser_workspace_manifest',
    ],
    {
      render: { leadingKind: 'browser' },
    }
  ),

  metadataEntry('request_confirmation', {
    render: {
      leadingKind: 'system-tools',
      activityKinds: ['user-confirmation'],
    },
  }),
  ...metadataEntries(
    [
      'inspect_system_environment',
      'get_system_metrics',
      'open_path',
      'reveal_path',
      'open_application',
      'refresh_shell_environment',
      'list_background_tasks',
      'associate_processes_with_projects',
      'list_open_ports',
      'get_session_edit_log',
    ],
    {
      render: { leadingKind: 'system-tools' },
    }
  ),

  metadataEntry('visualize_read_me', {
    render: { leadingKind: 'widget' },
  }),
  metadataEntry('show_widget', {
    render: {
      leadingKind: 'widget',
      dedicatedRender: true,
    },
  }),

  metadataEntry('create_word_document', {
    promptFeatureGate: 'office-document',
    render: { leadingKind: 'office-doc' },
  }),
  metadataEntry('create_spreadsheet', {
    promptFeatureGate: 'office-spreadsheet',
    render: { leadingKind: 'office-doc' },
  }),
  metadataEntry('create_presentation', {
    promptFeatureGate: 'office-presentation',
    render: { leadingKind: 'office-doc' },
  }),
  ...metadataEntries(['convert_word_to_pdf', 'convert_pdf_to_word'], {
    promptFeatureGate: 'office-pdf-convert',
    render: { leadingKind: 'office-doc' },
  }),
  metadataEntry('edit_pdf_document', {
    promptFeatureGate: 'office-pdf-edit',
    render: { leadingKind: 'office-doc' },
  }),
  metadataEntry('create_latex_pdf', {
    promptFeatureGate: 'office-latex-pdf',
    render: { leadingKind: 'office-doc' },
  }),
  metadataEntry('preview_office_document', {
    render: { leadingKind: 'office-doc' },
  }),

  metadataEntry('infer_active_project', {
    render: { leadingKind: 'active-project-infer' },
  }),
  metadataEntry('summarize_current_dev_environment', {
    render: { leadingKind: 'dev-environment-summary' },
  }),
  metadataEntry('workspace_roots', {
    categoryId: 'general',
    exposure: residentToolExposure(5),
    render: { leadingKind: 'workspace-roots' },
  }),
  ...metadataEntries(['discover_projects', 'list_recent_projects'], {
    render: { leadingKind: 'project-catalog' },
  }),
  ...metadataEntries(['get_project_info', 'get_project_context'], {
    render: { leadingKind: 'project-metadata' },
  }),
]) as Record<string, ToolMetadata>

const ToolRenderKindPrefixEntries: ReadonlyArray<[prefix: string, kind: ToolRenderKind]> = [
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

function normalizeToolName(toolName: string): string {
  return toolName.trim().toLowerCase()
}

function pickExposureByCategory(
  metadataByCategory: Record<ToolCategoryId, ToolMetadata>
): Record<ToolCategoryId, ToolExposurePolicy> {
  return Object.fromEntries(
    Object.entries(metadataByCategory).map(([categoryId, metadata]) => [
      categoryId,
      metadata.exposure ?? {},
    ])
  ) as Record<ToolCategoryId, ToolExposurePolicy>
}

function pickExposureByName(
  metadataByName: Record<string, ToolMetadata>
): Record<string, ToolExposurePolicy> {
  return Object.fromEntries(
    Object.entries(metadataByName).flatMap(([toolName, metadata]) =>
      metadata.exposure ? [[toolName, metadata.exposure]] : []
    )
  )
}

const DefaultToolExposureByCategory = pickExposureByCategory(DefaultToolMetadataByCategory)
const DefaultToolExposureByName = pickExposureByName(DefaultToolMetadataByName)

function getToolMetadata(toolName: string): Nullable<ToolMetadata> {
  return toNullable(DefaultToolMetadataByName[normalizeToolName(toolName)])
}

function getToolCategoryMetadata(categoryId: ToolCategoryId): ToolMetadata {
  return DefaultToolMetadataByCategory[categoryId]
}

function getToolMetadataCategoryId(toolName: string): Nullable<ToolCategoryId> {
  return toNullable(getToolMetadata(toolName)?.categoryId)
}

function getToolRenderKind(toolName: string): Nullable<ToolRenderKind> {
  return toNullable(getToolMetadata(toolName)?.render?.leadingKind)
}

function inferToolRenderKind(toolName: string): ToolRenderKind {
  const normalizedToolName = normalizeToolName(toolName)
  const exactKind = getToolRenderKind(normalizedToolName)
  if (exactKind) return exactKind

  for (const [prefix, kind] of ToolRenderKindPrefixEntries) {
    if (normalizedToolName.startsWith(prefix)) return kind
  }

  return 'generic'
}

function hasToolActivityKind(toolName: string, activityKind: ToolActivityKind): boolean {
  return !!getToolMetadata(toolName)?.render?.activityKinds?.includes(activityKind)
}

function getToolNamesByActivityKind(activityKind: ToolActivityKind): string[] {
  return Object.entries(DefaultToolMetadataByName)
    .filter(([, metadata]) => metadata.render?.activityKinds?.includes(activityKind))
    .map(([toolName]) => toolName)
}

function getToolNamesByRenderKind(renderKind: ToolRenderKind): string[] {
  return Object.entries(DefaultToolMetadataByName)
    .filter(([, metadata]) => metadata.render?.leadingKind === renderKind)
    .map(([toolName]) => toolName)
}

function hasDedicatedToolRender(toolName: string): boolean {
  return !!getToolMetadata(toolName)?.render?.dedicatedRender
}

function getDedicatedToolRenderNames(): string[] {
  return Object.entries(DefaultToolMetadataByName)
    .filter(([, metadata]) => metadata.render?.dedicatedRender)
    .map(([toolName]) => toolName)
}

function getToolPromptFeatureGate(
  toolName: string,
  categoryId?: LooseOptional<ToolCategoryId>
): Nullable<ChatPromptFeatureId> {
  const toolFeatureGate = getToolMetadata(toolName)?.promptFeatureGate
  if (toolFeatureGate) return toolFeatureGate

  return categoryId ? toNullable(getToolCategoryMetadata(categoryId).promptFeatureGate) : null
}

function getToolOrchestrationMetadata(toolName: string): Nullable<ToolOrchestrationMetadata> {
  return toNullable(getToolMetadata(toolName)?.orchestration)
}

export {
  DefaultToolExposureByCategory,
  DefaultToolExposureByName,
  DefaultToolMetadataByCategory,
  DefaultToolMetadataByName,
  getDedicatedToolRenderNames,
  getToolCategoryMetadata,
  getToolMetadata,
  getToolMetadataCategoryId,
  getToolNamesByActivityKind,
  getToolNamesByRenderKind,
  getToolOrchestrationMetadata,
  getToolPromptFeatureGate,
  getToolRenderKind,
  hasDedicatedToolRender,
  hasToolActivityKind,
  inferToolRenderKind,
  ToolExposureTierRank,
}
