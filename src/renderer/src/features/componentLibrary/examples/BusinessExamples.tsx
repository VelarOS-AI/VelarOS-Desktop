import {
  ToolResultSummaryList,
  WorkspaceGitCommitControlPreview,
  WorkspaceSessionControlPreview,
  type ToolResultSummaryItem,
} from '@components/business'
import { Badge, Inline, Panel } from '@velaros/ui-foundation'
import type { ComponentLibraryExample } from '@/features/componentLibrary/models/componentLibraryTypes'

function WorkspaceSessionControlExample() {
  return (
    <div data-library-business-control-sample>
      <WorkspaceSessionControlPreview />
    </div>
  )
}

const workspaceSessionControlExampleCode = `
import { WorkspaceSessionControlPreview } from '@components/business'

export function WorkspaceSessionControlExample() {
  return <WorkspaceSessionControlPreview />
}
`

const workspaceGitCommitControlExampleCode = `
import { WorkspaceGitCommitControlPreview } from '@components/business'

export function WorkspaceGitCommitControlExample() {
  return <WorkspaceGitCommitControlPreview />
}
`

function WorkspaceGitCommitControlExample() {
  return (
    <div data-library-git-control-sample>
      <WorkspaceGitCommitControlPreview />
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

function ToolResultRendererStatesExample() {
  return (
    <Panel variant="inset">
      <Inline gap="sm" wrap="wrap">
        <Badge variant="secondary">纯展示</Badge>
        <span>Renderer 作为视图层，不直接绑定 preload；副作用留在 hooks 或适配器后。</span>
      </Inline>
    </Panel>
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
  ],
  'workspace-git-commit-control': [
    {
      id: 'workspace-git-fixture',
      label: 'Fixture: dirty branch',
      node: <WorkspaceGitCommitControlExample />,
      code: workspaceGitCommitControlExampleCode,
    },
  ],
  'tool-result-summary-list': [
    {
      id: 'tool-result-fixture',
      label: 'Fixture: grouped tool results',
      node: <ToolResultSummaryListExample />,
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
