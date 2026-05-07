import {
  CheckCircleIcon,
  FolderIcon,
  GitBranchIcon,
  GitCommitIcon,
  GlobeIcon,
  RefreshCwIcon,
} from 'lucide-react'
import {
  MemoryOverviewPanel,
  MemoryRecordDetail,
  MemoryRecordList,
  DefaultEditorSelectRow,
  ModelProviderConfigCard,
  ModelSettingsStatusBlock,
  ModelSelectionControl,
  PermissionToggleCard,
  ProjectDiscoveryRootsPanel,
  SkillManagementPanel,
  SystemPromptAppendField,
  TeamModelMatrixCard,
  ToolCatalogPanel,
  ToolResultSummaryList,
  type MemoryOverviewAction,
  type MemoryOverviewMetric,
  type MemoryRecordDetailValue,
  type MemoryRecordListItem,
  type ModelProviderConfigCardControl,
  type ModelProviderConfigCardCopy,
  type ModelSelectionOption,
  type PermissionToggleItem,
  type ProjectDiscoveryRootItem,
  type SkillManagementEditorState,
  type SkillManagementListItem,
  type SkillManagementPanelCopy,
  type TeamModelMatrixCopy,
  type TeamModelMatrixProviderOption,
  type TeamModelMatrixRowViewModel,
  type TeamModelMatrixStrategyOption,
  type ToolCatalogCategory,
  type ToolResultSummaryItem,
} from '@/components/business'
import { Badge, Button, Inline, Panel, Stack } from '@/components/ui'
import type { ComponentLibraryExample } from './componentLibraryTypes'

function WorkspaceSessionControlExample() {
  return (
    <div data-library-business-sample="workspace">
      <div data-library-business-toolbar>
        <Inline gap="sm" wrap="wrap">
          <Badge variant="secondary">Active</Badge>
          <span>velaros-desktop</span>
        </Inline>
        <Button type="button" size="sm" variant="outline">
          Add workspace
        </Button>
      </div>

      <div data-library-business-list>
        <div data-library-business-row data-active="true">
          <FolderIcon size={15} />
          <span>Project root</span>
          <code>/Users/mac/VelarOS-Desktop</code>
        </div>
        <div data-library-business-row>
          <FolderIcon size={15} />
          <span>Session root</span>
          <code>.velaros/session</code>
        </div>
        <div data-library-business-row>
          <GlobeIcon size={15} />
          <span>Browser workspace</span>
          <code>localhost:5173</code>
        </div>
      </div>
    </div>
  )
}

function WorkspaceSessionControlStatesExample() {
  return (
    <Stack gap="sm">
      <Panel variant="inset">
        <Inline gap="sm" wrap="wrap">
          <Badge variant="outline">Add only</Badge>
          <span>No user workspace yet</span>
        </Inline>
      </Panel>
      <Panel variant="inset">
        <Inline gap="sm" wrap="wrap">
          <Badge variant="secondary">Read only</Badge>
          <span>Used inside locked or passive surfaces</span>
        </Inline>
      </Panel>
    </Stack>
  )
}

function WorkspaceGitCommitControlExample() {
  return (
    <div data-library-business-sample="git">
      <div data-library-business-toolbar>
        <Inline gap="sm" wrap="wrap">
          <GitBranchIcon size={15} />
          <span>codex/frontend-architecture-component-library</span>
        </Inline>
        <Badge variant="outline">3 files</Badge>
      </div>

      <div data-library-git-summary>
        <span data-library-git-added>+128</span>
        <span data-library-git-removed>-34</span>
      </div>

      <Inline gap="sm" wrap="wrap">
        <Button type="button" size="sm">
          <GitCommitIcon size={14} />
          Commit
        </Button>
        <Button type="button" size="sm" variant="outline">
          <RefreshCwIcon size={14} />
          Update
        </Button>
      </Inline>
    </div>
  )
}

function WorkspaceGitCommitControlStatesExample() {
  return (
    <Stack gap="sm">
      <Panel variant="inset">
        <Inline gap="sm" wrap="wrap">
          <Badge variant="secondary">Clean</Badge>
          <span>Commit action disabled when no files changed</span>
        </Inline>
      </Panel>
      <Panel variant="inset">
        <Inline gap="sm" wrap="wrap">
          <Badge variant="outline">Pending</Badge>
          <span>Branch switch and commit actions lock while running</span>
        </Inline>
      </Panel>
    </Stack>
  )
}

const modelSelectionOptions: ModelSelectionOption[] = [
  {
    value: 'gpt-5.4',
    label: 'gpt-5.4',
    description: 'Balanced everyday coding',
  },
  {
    value: 'gpt-5.3-codex',
    label: 'gpt-5.3-codex',
    description: 'Coding optimized',
  },
  {
    value: 'airjelly-auto',
    label: 'Auto',
    description: 'Provider-managed default',
  },
]

const modelProviderConfigCopy: ModelProviderConfigCardCopy = {
  providerLabel: 'Provider',
  providerHint: 'Choose the runtime provider used by chat and coding tasks.',
  apiKeyLabel: 'API key',
  modelLabel: 'Default model',
  modelHint: 'Pick the default model for new sessions.',
  validationValidLabel: 'Provider key is valid',
  validationInvalidLabel: 'Provider key is invalid',
}

const modelProviderConfigControl: ModelProviderConfigCardControl = {
  provider: {
    value: 'openrouter',
    options: [
      {
        value: 'openrouter',
        label: 'OpenRouter',
        description: 'Unified model gateway',
      },
      {
        value: 'openai',
        label: 'OpenAI',
        description: 'OpenAI API',
      },
      {
        value: 'anthropic',
        label: 'Anthropic',
        description: 'Claude models',
      },
    ],
    onChange: () => undefined,
  },
  apiKey: {
    value: 'sk-or-v1-example',
    hint: 'Stored locally and validated before use.',
    validationState: {
      status: 'valid',
      message: 'Provider key is valid',
    },
    actionLabel: 'Reset',
    actionDisabled: false,
    onChange: () => undefined,
    onBlur: () => undefined,
    onValidate: () => undefined,
  },
  model: {
    value: 'gpt-5.4',
    options: modelSelectionOptions,
    invalid: false,
    onChange: () => undefined,
  },
}

const invalidModelProviderConfigControl: ModelProviderConfigCardControl = {
  ...modelProviderConfigControl,
  apiKey: {
    ...modelProviderConfigControl.apiKey,
    value: 'invalid-key',
    validationState: {
      status: 'invalid',
      message: 'Provider rejected this key.',
    },
    actionLabel: 'Validate',
  },
}

const teamModelMatrixCopy: TeamModelMatrixCopy = {
  title: 'Team model matrix',
  hint: 'Tune provider routing and execution limits per worker role.',
  workerColumnLabel: 'Worker',
  providerColumnLabel: 'Provider',
  modelColumnLabel: 'Allowed models',
  maxStepsColumnLabel: 'Max steps',
}

const teamModelMatrixStrategyOptions: TeamModelMatrixStrategyOption[] = [
  { value: 'fast', label: 'Fast' },
  { value: 'balanced', label: 'Balanced' },
  { value: 'deep', label: 'Deep' },
]

const teamModelMatrixProviderOptions: TeamModelMatrixProviderOption[] = [
  { value: 'auto', label: 'Auto' },
  { value: 'chat-config', label: 'Chat config' },
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'openai', label: 'OpenAI' },
]

const teamModelMatrixRows: TeamModelMatrixRowViewModel[] = [
  {
    id: 'planner',
    workerLabel: 'Planner',
    workerDescription: 'Breaks the request into milestones.',
    provider: {
      value: 'auto',
      options: teamModelMatrixProviderOptions,
      onChange: () => undefined,
    },
    model: {
      kind: 'allowed-list',
      value: 'gpt-5.4\ngpt-5.3-codex',
      placeholder: 'One model per line',
      rows: 3,
      onChange: () => undefined,
    },
    maxSteps: {
      value: 8,
      min: 1,
      max: 50,
      onChange: () => undefined,
    },
  },
  {
    id: 'coder',
    workerLabel: 'Coder',
    workerDescription: 'Owns implementation and file edits.',
    provider: {
      value: 'openai',
      options: teamModelMatrixProviderOptions,
      onChange: () => undefined,
    },
    model: {
      kind: 'single-select',
      value: 'gpt-5.3-codex',
      options: [
        { value: '__team-provider-default__', label: 'Provider default' },
        { value: 'gpt-5.3-codex', label: 'gpt-5.3-codex' },
        { value: 'gpt-5.4', label: 'gpt-5.4' },
      ],
      placeholder: 'Provider default',
      onChange: () => undefined,
    },
    maxSteps: {
      value: 16,
      min: 1,
      max: 50,
      onChange: () => undefined,
    },
  },
]

const skillManagementCopy: SkillManagementPanelCopy = {
  createLabel: 'Create skill',
  listTitle: 'Skills',
  listMeta: '2 skills',
  emptyLabel: 'No skills configured',
  editorTitle: 'Edit skill',
  newTitle: 'New skill',
  enabledLabel: 'Enabled',
  disabledLabel: 'Disabled',
  nameLabel: 'Name',
  namePlaceholder: 'Skill name',
  descriptionLabel: 'Description',
  descriptionPlaceholder: 'Short description',
  priorityLabel: 'Priority',
  rolesLabel: 'Roles',
  markdownLabel: 'Markdown',
  markdownPlaceholder: 'Write the skill instructions...',
  deleteLabel: 'Delete',
  cancelLabel: 'Cancel',
  saveLabel: 'Save',
}

const skillManagementItems: SkillManagementListItem[] = [
  {
    id: 'skill-review',
    label: 'Architecture review',
    meta: 'Architect · Coder',
    enabled: true,
    selected: true,
    onSelect: () => undefined,
    onEnabledChange: () => undefined,
  },
  {
    id: 'skill-docs',
    label: 'Release notes',
    meta: 'Chat · Solo',
    enabled: false,
    selected: false,
    onSelect: () => undefined,
    onEnabledChange: () => undefined,
  },
]

const skillManagementEditor: SkillManagementEditorState = {
  mode: 'existing',
  enabled: true,
  label: 'Architecture review',
  description: 'Checks renderer changes against component-library and token rules.',
  priority: 120,
  markdown:
    '# Architecture review\n\nInspect changed renderer files and call out boundary leaks before release.',
  roleOptions: [
    { id: 'architect', label: 'Architect', checked: true, onChange: () => undefined },
    { id: 'coder', label: 'Coder', checked: true, onChange: () => undefined },
    { id: 'browser', label: 'Browser', checked: false, onChange: () => undefined },
    { id: 'solo-agent', label: 'Solo', checked: false, onChange: () => undefined },
  ],
  feedback: {
    tone: 'success',
    message: 'Skill saved.',
  },
  onEnabledChange: () => undefined,
  onLabelChange: () => undefined,
  onDescriptionChange: () => undefined,
  onPriorityChange: () => undefined,
  onMarkdownChange: () => undefined,
  onDelete: () => undefined,
  onSave: () => undefined,
}

const toolCatalogCategories: ToolCatalogCategory[] = [
  {
    id: 'workspace',
    title: 'Workspace',
    description: 'File, search and command tools used inside the active workspace.',
    meta: '3 / 4 enabled',
    tools: [
      {
        id: 'read-file',
        name: 'Read file',
        description: 'Inspect files in the current workspace.',
        meta: 'Permission: workspace read',
        enabled: true,
        onEnabledChange: () => undefined,
      },
      {
        id: 'run-command',
        name: 'Run command',
        description: 'Execute shell commands when explicitly allowed.',
        meta: 'Permission: workspace execute',
        enabled: false,
        onEnabledChange: () => undefined,
      },
    ],
  },
  {
    id: 'browser',
    title: 'Browser',
    description: 'Local browser inspection and interaction helpers.',
    meta: '1 / 1 enabled',
    tools: [
      {
        id: 'browser-screenshot',
        name: 'Capture page',
        description: 'Read visible page state for local UI verification.',
        meta: 'Permission: local browser',
        enabled: true,
        onEnabledChange: () => undefined,
      },
    ],
  },
]

const projectDiscoveryRoots: ProjectDiscoveryRootItem[] = [
  { path: '/Users/mac/VelarOS-Desktop' },
  { path: '/Users/mac/Projects/Workbench' },
]

const permissionToggleItems: PermissionToggleItem[] = [
  {
    id: 'full-access',
    title: 'Full workspace access',
    description: 'Allow broad filesystem and command capabilities when explicitly requested.',
    checked: false,
    onChange: () => undefined,
  },
  {
    id: 'debug-features',
    title: 'Debug features',
    description: 'Show development-only navigation entries and diagnostics.',
    checked: true,
    onChange: () => undefined,
  },
]

const transparentEditorIcon =
  'data:image/svg+xml;utf8,%3Csvg%20xmlns=%22http://www.w3.org/2000/svg%22%20viewBox=%220%200%2032%2032%22%3E%3Crect%20width=%2232%22%20height=%2232%22%20rx=%227%22%20fill=%22%232563eb%22/%3E%3Cpath%20d=%22M9%2011h14M9%2016h10M9%2021h13%22%20stroke=%22white%22%20stroke-width=%222.4%22%20stroke-linecap=%22round%22/%3E%3C/svg%3E'

function ModelSelectionControlExample() {
  return (
    <div data-library-business-sample="model">
      <ModelSelectionControl
        label="Select model"
        value="gpt-5.4"
        options={modelSelectionOptions}
        onChange={() => undefined}
      />
      <ModelSelectionControl
        label="Select model"
        value="gpt-5.3-codex"
        options={modelSelectionOptions}
        variant="bare"
        onChange={() => undefined}
      />
    </div>
  )
}

function ModelProviderConfigCardExample() {
  return (
    <ModelProviderConfigCard copy={modelProviderConfigCopy} control={modelProviderConfigControl} />
  )
}

function ModelProviderConfigCardInvalidExample() {
  return (
    <ModelProviderConfigCard
      copy={modelProviderConfigCopy}
      control={invalidModelProviderConfigControl}
    />
  )
}

function ModelSettingsStatusBlockExample() {
  return (
    <ModelSettingsStatusBlock
      compatibilityNote="This provider routes through OpenRouter-compatible model IDs."
      saveState={{ status: 'saving', message: 'Saving...' }}
    />
  )
}

function TeamModelMatrixCardExample() {
  return (
    <TeamModelMatrixCard
      copy={teamModelMatrixCopy}
      strategy="balanced"
      strategyOptions={teamModelMatrixStrategyOptions}
      rows={teamModelMatrixRows}
      onStrategyChange={() => undefined}
    />
  )
}

function SkillManagementPanelExample() {
  return (
    <SkillManagementPanel
      copy={skillManagementCopy}
      items={skillManagementItems}
      editor={skillManagementEditor}
      onCreate={() => undefined}
    />
  )
}

function ToolCatalogPanelExample() {
  return <ToolCatalogPanel categories={toolCatalogCategories} />
}

function ProjectDiscoveryRootsPanelExample() {
  return (
    <ProjectDiscoveryRootsPanel
      title="Project discovery roots"
      description="Scan these folders for projects that can be opened from chat and workbench."
      addLabel="Add root"
      roots={projectDiscoveryRoots}
      removeLabel="Remove"
      feedback={{ tone: 'success', message: 'Root list updated.' }}
      onAddRoot={() => undefined}
      onRemoveRoot={() => undefined}
    />
  )
}

function DefaultEditorSelectRowExample() {
  return (
    <DefaultEditorSelectRow
      title="Default editor"
      description="Choose which editor app opens project files from VelarOS."
      value="visual-studio-code"
      options={[
        { value: 'system', label: 'System default' },
        {
          value: 'visual-studio-code',
          label: 'Visual Studio Code',
          iconDataUrl: transparentEditorIcon,
        },
      ]}
      onChange={() => undefined}
    />
  )
}

function SystemPromptAppendFieldExample() {
  return (
    <SystemPromptAppendField
      title="Append system prompt"
      description="Extra user instructions that are appended to the default system prompt."
      value="Prefer concise plans and explain user-visible tradeoffs before code changes."
      placeholder="Write additional system instructions..."
      onChange={() => undefined}
    />
  )
}

function PermissionToggleCardExample() {
  return <PermissionToggleCard items={permissionToggleItems} />
}

const memoryRecordItems: MemoryRecordListItem[] = [
  {
    id: 'memory-project-brief',
    title: 'Frontend refactor direction',
    summary:
      'Component library, visual domain and business components are tracked as the current renderer baseline.',
    badges: [
      { id: 'kind', label: 'Project', variant: 'outline' },
      { id: 'status', label: 'Ready', variant: 'secondary' },
    ],
    footerItems: ['May 7, 2026', 'Hybrid · 91%'],
  },
  {
    id: 'memory-user-style',
    title: 'Preferred delivery rhythm',
    summary:
      'Work in larger rounds, avoid full checks during every intermediate step, and keep branches isolated.',
    badges: [{ id: 'kind', label: 'User', variant: 'outline' }],
    footerItems: ['May 6, 2026'],
  },
]

const memoryOverviewMetrics: MemoryOverviewMetric[] = [
  { id: 'total', label: 'Total', value: 128 },
  { id: 'ready', label: 'Ready', value: 121 },
  { id: 'issues', label: 'Needs index', value: 7 },
]

const memoryOverviewActions: MemoryOverviewAction[] = [
  { id: 'refresh', label: 'Refresh', onClick: () => undefined },
  { id: 'reindex', label: 'Reindex issues', onClick: () => undefined },
  { id: 'create', label: 'Create', variant: 'default', onClick: () => undefined },
]

function MemoryOverviewPanelExample() {
  return (
    <div data-library-business-sample="memory">
      <MemoryOverviewPanel
        query={{
          value: 'architecture',
          placeholder: 'Search memory',
          onChange: () => undefined,
        }}
        kindFilter={{
          value: 'all',
          options: [
            { value: 'all', label: 'All' },
            { value: 'project', label: 'Project' },
            { value: 'user', label: 'User' },
          ],
          onChange: () => undefined,
        }}
        includeArchived={{
          checked: false,
          label: 'Include archived',
          onChange: () => undefined,
        }}
        actions={memoryOverviewActions}
        metrics={memoryOverviewMetrics}
        feedback={{ tone: 'success', message: 'Memory index is up to date.' }}
      />
    </div>
  )
}

const memoryRecordDetailValue: MemoryRecordDetailValue = {
  title: 'Frontend refactor direction',
  badges: [
    { id: 'status', label: 'Ready', variant: 'secondary' },
    { id: 'archived', label: 'Project', variant: 'outline' },
  ],
  actions: [
    { id: 'edit', label: 'Edit', onClick: () => undefined },
    { id: 'reindex', label: 'Reindex', onClick: () => undefined },
    { id: 'archive', label: 'Archive', onClick: () => undefined },
    {
      id: 'delete',
      label: 'Delete',
      variant: 'destructive',
      onClick: () => undefined,
    },
  ],
  sections: [
    {
      id: 'summary',
      label: 'Summary',
      content:
        'Renderer architecture work is moving repeated surfaces into visible business components.',
    },
    {
      id: 'content',
      label: 'Content',
      content:
        'Keep component props as view models. Do not bind business components directly to IPC DTOs.',
      tone: 'code',
    },
  ],
  tagSection: {
    label: 'Tags',
    tags: ['frontend', 'architecture', 'component-library'],
  },
}

function MemoryRecordListExample() {
  return (
    <div data-library-business-sample="memory">
      <MemoryRecordList
        items={memoryRecordItems}
        selectedId="memory-project-brief"
        emptyLabel="No memory records"
        onSelect={() => undefined}
      />
    </div>
  )
}

function MemoryRecordDetailExample() {
  return (
    <div data-library-business-sample="memory">
      <MemoryRecordDetail value={memoryRecordDetailValue} emptyLabel="Select a memory" />
    </div>
  )
}

function MemoryRecordDetailEmptyExample() {
  return (
    <div data-library-business-sample="memory">
      <MemoryRecordDetail value={null} emptyLabel="Select a memory" />
    </div>
  )
}

function MemoryRecordListEmptyExample() {
  return (
    <div data-library-business-sample="memory">
      <MemoryRecordList items={[]} emptyLabel="No matching memory" onSelect={() => undefined} />
    </div>
  )
}

const toolResultSummaryItems: ToolResultSummaryItem[] = [
  {
    id: 'command-typecheck',
    kind: 'command',
    tone: 'success',
    label: 'Run command',
    detail: 'bun run typecheck:web',
    detailTitle: 'bun run typecheck:web',
    statusLabel: 'passed',
  },
  {
    id: 'file-change-component-library',
    kind: 'file-change',
    tone: 'success',
    label: 'File changes',
    detail: 'ComponentLibraryPage.tsx',
    detailTitle: 'ComponentLibraryPage.tsx',
    statusLabel: '+42 -8',
  },
  {
    id: 'plan-update',
    kind: 'plan',
    tone: 'running',
    label: 'Plan update',
    detail: '3/5 steps complete',
    detailTitle: '3/5 steps complete',
    statusLabel: 'running',
  },
]

function ToolResultSummaryListExample() {
  return (
    <div data-library-business-sample="tool-result">
      <ToolResultSummaryList items={toolResultSummaryItems} />
    </div>
  )
}

function ToolResultSummaryListEmptyExample() {
  return (
    <div data-library-business-sample="tool-result">
      <ToolResultSummaryList items={[]} emptyLabel="No tool activity yet" />
    </div>
  )
}

function ToolResultRendererStatesExample() {
  return (
    <Stack gap="sm">
      <Panel variant="inset">
        <Inline gap="sm" wrap="wrap">
          <CheckCircleIcon size={15} />
          <Badge variant="secondary">Pure display</Badge>
          <span>Safe to promote once it has no direct preload calls</span>
        </Inline>
      </Panel>
      <Panel variant="inset">
        <Inline gap="sm" wrap="wrap">
          <Badge variant="outline">Side-effect adapter</Badge>
          <span>Open path, preview and rollback actions stay behind hooks</span>
        </Inline>
      </Panel>
    </Stack>
  )
}

export const businessComponentExamples: Record<string, ComponentLibraryExample[]> = {
  'workspace-session-control': [
    {
      id: 'workspace-session-fixture',
      label: 'Fixture: workspace picker',
      node: <WorkspaceSessionControlExample />,
    },
    {
      id: 'workspace-session-states',
      label: 'Fixture: states',
      node: <WorkspaceSessionControlStatesExample />,
    },
  ],
  'workspace-git-commit-control': [
    {
      id: 'workspace-git-fixture',
      label: 'Fixture: dirty branch',
      node: <WorkspaceGitCommitControlExample />,
    },
    {
      id: 'workspace-git-states',
      label: 'Fixture: states',
      node: <WorkspaceGitCommitControlStatesExample />,
    },
  ],
  'model-selection-control': [
    {
      id: 'model-selection-fixture',
      label: 'Fixture: model choices',
      node: <ModelSelectionControlExample />,
    },
  ],
  'model-provider-config-card': [
    {
      id: 'model-provider-config-valid',
      label: 'Fixture: validated provider',
      node: <ModelProviderConfigCardExample />,
    },
    {
      id: 'model-provider-config-invalid',
      label: 'Fixture: invalid key',
      node: <ModelProviderConfigCardInvalidExample />,
    },
  ],
  'model-settings-status-block': [
    {
      id: 'model-settings-status-fixture',
      label: 'Fixture: compatibility note and saving state',
      node: <ModelSettingsStatusBlockExample />,
    },
  ],
  'team-model-matrix-card': [
    {
      id: 'team-model-matrix-fixture',
      label: 'Fixture: team routing matrix',
      node: <TeamModelMatrixCardExample />,
    },
  ],
  'skill-management-panel': [
    {
      id: 'skill-management-fixture',
      label: 'Fixture: editable skill library',
      node: <SkillManagementPanelExample />,
    },
  ],
  'tool-catalog-panel': [
    {
      id: 'tool-catalog-fixture',
      label: 'Fixture: grouped tool toggles',
      node: <ToolCatalogPanelExample />,
    },
  ],
  'project-discovery-roots-panel': [
    {
      id: 'project-discovery-roots-fixture',
      label: 'Fixture: scan roots',
      node: <ProjectDiscoveryRootsPanelExample />,
    },
  ],
  'default-editor-select-row': [
    {
      id: 'default-editor-select-fixture',
      label: 'Fixture: detected editor',
      node: <DefaultEditorSelectRowExample />,
    },
  ],
  'system-prompt-append-field': [
    {
      id: 'system-prompt-append-fixture',
      label: 'Fixture: custom prompt text',
      node: <SystemPromptAppendFieldExample />,
    },
  ],
  'permission-toggle-card': [
    {
      id: 'permission-toggle-fixture',
      label: 'Fixture: grouped toggles',
      node: <PermissionToggleCardExample />,
    },
  ],
  'memory-record-list': [
    {
      id: 'memory-record-list-fixture',
      label: 'Fixture: selectable memory records',
      node: <MemoryRecordListExample />,
    },
    {
      id: 'memory-record-list-empty',
      label: 'Fixture: empty state',
      node: <MemoryRecordListEmptyExample />,
    },
  ],
  'memory-overview-panel': [
    {
      id: 'memory-overview-fixture',
      label: 'Fixture: filters and metrics',
      node: <MemoryOverviewPanelExample />,
    },
  ],
  'memory-record-detail': [
    {
      id: 'memory-record-detail-fixture',
      label: 'Fixture: memory detail',
      node: <MemoryRecordDetailExample />,
    },
    {
      id: 'memory-record-detail-empty',
      label: 'Fixture: empty state',
      node: <MemoryRecordDetailEmptyExample />,
    },
  ],
  'tool-result-summary-list': [
    {
      id: 'tool-result-fixture',
      label: 'Fixture: grouped tool results',
      node: <ToolResultSummaryListExample />,
    },
    {
      id: 'tool-result-empty',
      label: 'Fixture: empty state',
      node: <ToolResultSummaryListEmptyExample />,
    },
  ],
  'tool-result-live-renderers': [
    {
      id: 'tool-result-states',
      label: 'Fixture: promotion states',
      node: <ToolResultRendererStatesExample />,
    },
  ],
}
