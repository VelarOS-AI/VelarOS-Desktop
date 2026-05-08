import {
  CheckCircleIcon,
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
  WorkspaceGitCommitControlPreview,
  WorkspaceSessionControlPreview,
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
import { Badge, Inline, Panel, Stack } from '@/components/ui'
import type { ComponentLibraryExample } from '@/features/componentLibrary/models/componentLibraryTypes'

function WorkspaceSessionControlExample() {
  return (
    <div data-library-business-control-sample>
      <WorkspaceSessionControlPreview />
    </div>
  )
}

function WorkspaceSessionControlStatesExample() {
  return (
    <Stack gap="sm">
      <Panel variant="inset">
        <Inline gap="sm" wrap="wrap">
          <WorkspaceSessionControlPreview
            activeLabel="session"
            source="session"
            showAddButton={false}
            readOnly
          />
          <Badge variant="outline">仅添加</Badge>
          <span>暂无用户工作区</span>
        </Inline>
      </Panel>
      <Panel variant="inset">
        <Inline gap="sm" wrap="wrap">
          <WorkspaceSessionControlPreview
            activeLabel="localhost:5173"
            source="browser"
            variant="plain"
            showAddButton={false}
            readOnly
          />
          <Badge variant="secondary">只读</Badge>
          <span>用于锁定或被动展示界面</span>
        </Inline>
      </Panel>
    </Stack>
  )
}

const workspaceSessionControlExampleCode = `
import { WorkspaceSessionControlPreview } from '@/components/business'

export function WorkspaceSessionControlExample() {
  return <WorkspaceSessionControlPreview />
}
`

const workspaceSessionControlStatesExampleCode = `
import { WorkspaceSessionControlPreview } from '@/components/business'

export function WorkspaceSessionControlStatesExample() {
  return (
    <>
      <WorkspaceSessionControlPreview
        activeLabel="session"
        source="session"
        showAddButton={false}
        readOnly
      />
      <WorkspaceSessionControlPreview
        activeLabel="localhost:5173"
        source="browser"
        variant="plain"
        showAddButton={false}
        readOnly
      />
    </>
  )
}
`

const workspaceGitCommitControlExampleCode = `
import { WorkspaceGitCommitControlPreview } from '@/components/business'

export function WorkspaceGitCommitControlExample() {
  return <WorkspaceGitCommitControlPreview />
}
`

const workspaceGitCommitControlStatesExampleCode = `
import { WorkspaceGitCommitControlPreview } from '@/components/business'

export function WorkspaceGitCommitControlStatesExample() {
  return (
    <>
      <WorkspaceGitCommitControlPreview branch="main" dirty={false} changedFiles={0} />
      <WorkspaceGitCommitControlPreview
        branch="feature/component-library"
        additions={48}
        deletions={12}
        changedFiles={5}
        pendingAction="commit"
      />
    </>
  )
}
`

function WorkspaceGitCommitControlExample() {
  return (
    <div data-library-git-control-sample>
      <WorkspaceGitCommitControlPreview />
    </div>
  )
}

function WorkspaceGitCommitControlStatesExample() {
  return (
    <Stack gap="sm">
      <Panel variant="inset">
        <Inline gap="sm" wrap="wrap" align="center">
          <WorkspaceGitCommitControlPreview
            branch="main"
            additions={0}
            deletions={0}
            changedFiles={0}
            dirty={false}
          />
          <Badge variant="secondary">干净</Badge>
          <span>没有文件改动时禁用提交操作</span>
        </Inline>
      </Panel>
      <Panel variant="inset">
        <Inline gap="sm" wrap="wrap" align="center">
          <WorkspaceGitCommitControlPreview
            branch="feature/component-library"
            additions={48}
            deletions={12}
            changedFiles={5}
            pendingAction="commit"
          />
          <Badge variant="outline">处理中</Badge>
          <span>分支切换和提交运行中会被锁定</span>
        </Inline>
      </Panel>
    </Stack>
  )
}

const modelSelectionOptions: ModelSelectionOption[] = [
  {
    value: 'gpt-5.4',
    label: 'gpt-5.4',
    description: '日常编码均衡模式',
  },
  {
    value: 'gpt-5.3-codex',
    label: 'gpt-5.3-codex',
    description: '编码优化模型',
  },
  {
    value: 'airjelly-auto',
    label: '自动',
    description: '由提供商管理默认值',
  },
]

const modelProviderConfigCopy: ModelProviderConfigCardCopy = {
  providerLabel: '提供商',
  providerHint: '选择对话和编码任务使用的运行时提供商。',
  apiKeyLabel: 'API key',
  modelLabel: '默认模型',
  modelHint: '选择新会话的默认模型。',
  validationValidLabel: '提供商密钥有效',
  validationInvalidLabel: '提供商密钥无效',
}

const modelProviderConfigControl: ModelProviderConfigCardControl = {
  provider: {
    value: 'openrouter',
    options: [
      {
        value: 'openrouter',
        label: 'OpenRouter',
        description: '统一模型网关',
      },
      {
        value: 'openai',
        label: 'OpenAI',
        description: 'OpenAI API',
      },
      {
        value: 'anthropic',
        label: 'Anthropic',
        description: 'Claude 模型',
      },
    ],
    onChange: () => undefined,
  },
  apiKey: {
    value: 'sk-or-v1-example',
    hint: '本地保存，并在使用前校验。',
    validationState: {
      status: 'valid',
      message: '提供商密钥有效',
    },
    actionLabel: '重置',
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
      message: '提供商拒绝了该密钥。',
    },
    actionLabel: '校验',
  },
}

const teamModelMatrixCopy: TeamModelMatrixCopy = {
  title: '团队模型矩阵',
  hint: '按 worker 角色调节提供商路由和执行限制。',
  workerColumnLabel: 'Worker',
  providerColumnLabel: '提供商',
  modelColumnLabel: '允许模型',
  maxStepsColumnLabel: '最大步数',
}

const teamModelMatrixStrategyOptions: TeamModelMatrixStrategyOption[] = [
  { value: 'fast', label: '快速' },
  { value: 'balanced', label: '均衡' },
  { value: 'deep', label: '深入' },
]

const teamModelMatrixProviderOptions: TeamModelMatrixProviderOption[] = [
  { value: 'auto', label: '自动' },
  { value: 'chat-config', label: '对话配置' },
  { value: 'openrouter', label: 'OpenRouter' },
  { value: 'openai', label: 'OpenAI' },
]

const teamModelMatrixRows: TeamModelMatrixRowViewModel[] = [
  {
    id: 'planner',
    workerLabel: '规划者',
    workerDescription: '把请求拆成阶段性任务。',
    provider: {
      value: 'auto',
      options: teamModelMatrixProviderOptions,
      onChange: () => undefined,
    },
    model: {
      kind: 'allowed-list',
      value: 'gpt-5.4\ngpt-5.3-codex',
      placeholder: '每行一个模型',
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
    workerLabel: '编码者',
    workerDescription: '负责实现和文件编辑。',
    provider: {
      value: 'openai',
      options: teamModelMatrixProviderOptions,
      onChange: () => undefined,
    },
    model: {
      kind: 'single-select',
      value: 'gpt-5.3-codex',
      options: [
        { value: '__team-provider-default__', label: '提供商默认' },
        { value: 'gpt-5.3-codex', label: 'gpt-5.3-codex' },
        { value: 'gpt-5.4', label: 'gpt-5.4' },
      ],
      placeholder: '提供商默认',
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
  createLabel: '创建技能',
  listTitle: '技能',
  listMeta: '2 个技能',
  emptyLabel: '暂无技能配置',
  editorTitle: '编辑技能',
  newTitle: '新技能',
  enabledLabel: '已启用',
  disabledLabel: '已停用',
  nameLabel: '名称',
  namePlaceholder: '技能名称',
  descriptionLabel: '描述',
  descriptionPlaceholder: '简短描述',
  priorityLabel: '优先级',
  rolesLabel: '角色',
  markdownLabel: 'Markdown',
  markdownPlaceholder: '填写技能说明...',
  deleteLabel: '删除',
  cancelLabel: '取消',
  saveLabel: '保存',
}

const skillManagementItems: SkillManagementListItem[] = [
  {
    id: 'skill-review',
    label: '架构审阅',
    meta: '架构师 · 编码者',
    enabled: true,
    selected: true,
    onSelect: () => undefined,
    onEnabledChange: () => undefined,
  },
  {
    id: 'skill-docs',
    label: '发布说明',
    meta: '对话 · 单人',
    enabled: false,
    selected: false,
    onSelect: () => undefined,
    onEnabledChange: () => undefined,
  },
]

const skillManagementEditor: SkillManagementEditorState = {
  mode: 'existing',
  enabled: true,
  label: '架构审阅',
  description: '根据组件库和 token 规则检查 renderer 改动。',
  priority: 120,
  markdown: '# 架构审阅\n\n检查 renderer 改动文件，并在发布前指出边界泄漏。',
  roleOptions: [
    { id: 'architect', label: '架构师', checked: true, onChange: () => undefined },
    { id: 'coder', label: '编码者', checked: true, onChange: () => undefined },
    { id: 'browser', label: '浏览器', checked: false, onChange: () => undefined },
    { id: 'solo-agent', label: '单人', checked: false, onChange: () => undefined },
  ],
  feedback: {
    tone: 'success',
    message: '技能已保存。',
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
    title: '工作区',
    description: '活动工作区内使用的文件、搜索和命令工具。',
    meta: '已启用 3 / 4',
    tools: [
      {
        id: 'read-file',
        name: '读取文件',
        description: '查看当前工作区中的文件。',
        meta: '权限：工作区读取',
        enabled: true,
        onEnabledChange: () => undefined,
      },
      {
        id: 'run-command',
        name: '运行命令',
        description: '在明确允许时执行 shell 命令。',
        meta: '权限：工作区执行',
        enabled: false,
        onEnabledChange: () => undefined,
      },
    ],
  },
  {
    id: 'browser',
    title: '浏览器',
    description: '本地浏览器检查和交互辅助能力。',
    meta: '已启用 1 / 1',
    tools: [
      {
        id: 'browser-screenshot',
        name: '截取页面',
        description: '读取可见页面状态，用于本地 UI 验证。',
        meta: '权限：本地浏览器',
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
    title: '完整工作区访问',
    description: '在明确请求时允许更广泛的文件系统和命令能力。',
    checked: false,
    onChange: () => undefined,
  },
  {
    id: 'debug-features',
    title: '调试功能',
    description: '显示仅开发环境使用的导航入口和诊断信息。',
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
        label="选择模型"
        value="gpt-5.4"
        options={modelSelectionOptions}
        onChange={() => undefined}
      />
      <ModelSelectionControl
        label="选择模型"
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
      compatibilityNote="该提供商通过 OpenRouter 兼容模型 ID 路由。"
      saveState={{ status: 'saving', message: '保存中...' }}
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
      title="项目发现根目录"
      description="扫描这些文件夹，用于从对话和工作台打开项目。"
      addLabel="添加根目录"
      roots={projectDiscoveryRoots}
      removeLabel="移除"
      feedback={{ tone: 'success', message: '根目录列表已更新。' }}
      onAddRoot={() => undefined}
      onRemoveRoot={() => undefined}
    />
  )
}

function DefaultEditorSelectRowExample() {
  return (
    <DefaultEditorSelectRow
      title="默认编辑器"
      description="选择 VelarOS 打开项目文件时使用的编辑器应用。"
      value="visual-studio-code"
      options={[
        { value: 'system', label: '系统默认' },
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
      title="追加系统提示词"
      description="追加到默认系统提示词后的额外用户说明。"
      value="偏好简洁计划，并在改代码前说明用户可感知的取舍。"
      placeholder="填写额外系统说明..."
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
    title: '前端重构方向',
    summary: '组件库、视觉域和业务组件被跟踪为当前 renderer 基线。',
    badges: [
      { id: 'kind', label: '项目', variant: 'outline' },
      { id: 'status', label: '就绪', variant: 'secondary' },
    ],
    footerItems: ['2026 年 5 月 7 日', '混合 · 91%'],
  },
  {
    id: 'memory-user-style',
    title: '偏好的交付节奏',
    summary: '每轮多推进一些，中间步骤避免全量检查，并保持分支隔离。',
    badges: [{ id: 'kind', label: '用户', variant: 'outline' }],
    footerItems: ['2026 年 5 月 6 日'],
  },
]

const memoryOverviewMetrics: MemoryOverviewMetric[] = [
  { id: 'total', label: '总数', value: 128 },
  { id: 'ready', label: '就绪', value: 121 },
  { id: 'issues', label: '待索引', value: 7 },
]

const memoryOverviewActions: MemoryOverviewAction[] = [
  { id: 'refresh', label: '刷新', onClick: () => undefined },
  { id: 'reindex', label: '重新索引问题项', onClick: () => undefined },
  { id: 'create', label: '创建', variant: 'default', onClick: () => undefined },
]

function MemoryOverviewPanelExample() {
  return (
    <div data-library-business-sample="memory">
      <MemoryOverviewPanel
        query={{
          value: 'architecture',
          placeholder: '搜索记忆',
          onChange: () => undefined,
        }}
        kindFilter={{
          value: 'all',
          options: [
            { value: 'all', label: '全部' },
            { value: 'project', label: '项目' },
            { value: 'user', label: '用户' },
          ],
          onChange: () => undefined,
        }}
        includeArchived={{
          checked: false,
          label: '包含已归档',
          onChange: () => undefined,
        }}
        actions={memoryOverviewActions}
        metrics={memoryOverviewMetrics}
        feedback={{ tone: 'success', message: '记忆索引已是最新。' }}
      />
    </div>
  )
}

const memoryRecordDetailValue: MemoryRecordDetailValue = {
  title: '前端重构方向',
  badges: [
    { id: 'status', label: '就绪', variant: 'secondary' },
    { id: 'archived', label: '项目', variant: 'outline' },
  ],
  actions: [
    { id: 'edit', label: '编辑', onClick: () => undefined },
    { id: 'reindex', label: '重新索引', onClick: () => undefined },
    { id: 'archive', label: '归档', onClick: () => undefined },
    {
      id: 'delete',
      label: '删除',
      variant: 'destructive',
      onClick: () => undefined,
    },
  ],
  sections: [
    {
      id: 'summary',
      label: '摘要',
      content: 'Renderer 架构正在把重复界面迁移到可见的业务组件中。',
    },
    {
      id: 'content',
      label: '内容',
      content: '保持组件 props 为 view model。不要把业务组件直接绑定到 IPC DTO。',
      tone: 'code',
    },
  ],
  tagSection: {
    label: '标签',
    tags: ['frontend', 'architecture', 'component-library'],
  },
}

function MemoryRecordListExample() {
  return (
    <div data-library-business-sample="memory">
      <MemoryRecordList
        items={memoryRecordItems}
        selectedId="memory-project-brief"
        emptyLabel="暂无记忆记录"
        onSelect={() => undefined}
      />
    </div>
  )
}

function MemoryRecordDetailExample() {
  return (
    <div data-library-business-sample="memory">
      <MemoryRecordDetail value={memoryRecordDetailValue} emptyLabel="选择一条记忆" />
    </div>
  )
}

function MemoryRecordDetailEmptyExample() {
  return (
    <div data-library-business-sample="memory">
      <MemoryRecordDetail value={null} emptyLabel="选择一条记忆" />
    </div>
  )
}

function MemoryRecordListEmptyExample() {
  return (
    <div data-library-business-sample="memory">
      <MemoryRecordList items={[]} emptyLabel="没有匹配的记忆" onSelect={() => undefined} />
    </div>
  )
}

const toolResultSummaryItems: ToolResultSummaryItem[] = [
  {
    id: 'command-typecheck',
    kind: 'command',
    tone: 'success',
    label: '运行命令',
    detail: 'bun run typecheck:web',
    detailTitle: 'bun run typecheck:web',
    statusLabel: '已通过',
  },
  {
    id: 'file-change-component-library',
    kind: 'file-change',
    tone: 'success',
    label: '文件改动',
    detail: 'ComponentLibraryPage.tsx',
    detailTitle: 'ComponentLibraryPage.tsx',
    statusLabel: '+42 -8',
  },
  {
    id: 'plan-update',
    kind: 'plan',
    tone: 'running',
    label: '计划更新',
    detail: '已完成 3/5 步',
    detailTitle: '已完成 3/5 步',
    statusLabel: '运行中',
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
      <ToolResultSummaryList items={[]} emptyLabel="暂无工具活动" />
    </div>
  )
}

function ToolResultRendererStatesExample() {
  return (
    <Stack gap="sm">
      <Panel variant="inset">
        <Inline gap="sm" wrap="wrap">
          <CheckCircleIcon size={15} />
          <Badge variant="secondary">纯展示</Badge>
          <span>没有直接 preload 调用后即可提升</span>
        </Inline>
      </Panel>
      <Panel variant="inset">
        <Inline gap="sm" wrap="wrap">
          <Badge variant="outline">副作用适配器</Badge>
          <span>打开路径、预览和回滚动作留在 hooks 后面</span>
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
      code: workspaceSessionControlExampleCode,
    },
    {
      id: 'workspace-session-states',
      label: 'Fixture: states',
      node: <WorkspaceSessionControlStatesExample />,
      code: workspaceSessionControlStatesExampleCode,
    },
  ],
  'workspace-git-commit-control': [
    {
      id: 'workspace-git-fixture',
      label: 'Fixture: dirty branch',
      node: <WorkspaceGitCommitControlExample />,
      code: workspaceGitCommitControlExampleCode,
    },
    {
      id: 'workspace-git-states',
      label: 'Fixture: states',
      node: <WorkspaceGitCommitControlStatesExample />,
      code: workspaceGitCommitControlStatesExampleCode,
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
