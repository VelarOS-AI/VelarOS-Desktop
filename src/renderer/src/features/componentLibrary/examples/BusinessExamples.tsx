import { Badge, Inline, Panel } from '@velaros/ui-foundation'

import type { ToolCallBlock as ToolCallBlockType } from '@shared/types'
import {
  SessionStickyDock,
  type SessionStickyDockItem,
  type ToolResultSummaryItem,
  ToolResultSummaryList,
  WorkspaceAutoApprovalNoticeCard,
  WorkspaceGitCommitControlPreview,
  WorkspaceSessionControlPreview,
} from '@components/business'
import { ToolCallBlock } from '@components/debug'
import type { ComponentLibraryExample } from '@/features/componentLibrary/models/componentLibraryTypes'
import { useI18n } from '@/i18n'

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

function ToolResultSummaryListExample() {
  const { t } = useI18n()
  const toolResultSummaryItems: ToolResultSummaryItem[] = [
    {
      id: 'command-typecheck',
      kind: 'command',
      tone: 'success',
      label: t('componentLibrary.exampleBusinessCommandLabel'),
      detail: 'bun run scripts:run typecheck:web',
      detailTitle: 'bun run scripts:run typecheck:web',
      statusLabel: t('componentLibrary.exampleBusinessCommandPassed'),
    },
    {
      id: 'file-change-component-library',
      kind: 'file-change',
      tone: 'success',
      label: t('componentLibrary.exampleBusinessFileChange'),
      detail: 'ComponentLibraryPage.tsx',
      detailTitle: 'ComponentLibraryPage.tsx',
      statusLabel: '+42 -8',
    },
    {
      id: 'plan-update',
      kind: 'plan',
      tone: 'running',
      label: t('componentLibrary.exampleBusinessPlanUpdate'),
      detail: t('componentLibrary.exampleBusinessPlanProgress'),
      detailTitle: t('componentLibrary.exampleBusinessPlanProgress'),
      statusLabel: t('componentLibrary.exampleBusinessRunning'),
    },
  ]

  return (
    <div data-library-business-sample="tool-result">
      <ToolResultSummaryList items={toolResultSummaryItems} />
    </div>
  )
}

function ToolResultRendererStatesExample() {
  const { t } = useI18n()

  return (
    <Panel variant="inset">
      <Inline gap="sm" wrap="wrap">
        <Badge variant="secondary">{t('componentLibrary.exampleBusinessPresentationBadge')}</Badge>
        <span>{t('componentLibrary.exampleBusinessPresentationDescription')}</span>
      </Inline>
    </Panel>
  )
}

function SessionStickyDockExample() {
  const planToolBlock: ToolCallBlockType = {
    type: 'tool-call',
    toolCallId: 'library-plan-update',
    toolName: 'update_plan',
    args: {
      explanation: '把会话级提醒固定在对话顶部，展开时不遮挡卡片操作。',
      plan: [
        {
          step: '完成业务组件拆分',
          status: 'completed',
        },
        {
          step: '补组件库 fixture',
          status: 'in_progress',
        },
        {
          step: '跑类型和组件库校验',
          status: 'pending',
        },
      ],
    },
    result: {
      explanation: '计划卡片复用原 update_plan 渲染器。',
      plan: [
        {
          step: '完成业务组件拆分',
          status: 'completed',
        },
        {
          step: '补组件库 fixture',
          status: 'in_progress',
        },
        {
          step: '跑类型和组件库校验',
          status: 'pending',
        },
      ],
    },
  }
  const stickyDockItems: SessionStickyDockItem[] = [
    {
      id: 'library-workspace-auto-approval',
      createdAt: Date.now() - 120_000,
      content: <WorkspaceAutoApprovalNoticeCard onDismiss={() => undefined} />,
    },
    {
      id: 'library-plan-update',
      createdAt: Date.now() - 60_000,
      content: <ToolCallBlock block={planToolBlock} compact />,
    },
  ]

  return (
    <div data-library-session-sticky-dock>
      <SessionStickyDock initialCollapsed={false} items={stickyDockItems} />
    </div>
  )
}

const sessionStickyDockExampleCode = `
import {
  SessionStickyDock,
  type SessionStickyDockItem,
} from '@components/business'
import { ToolCallBlock } from '@components/debug'
import type { ToolCallBlock as ToolCallBlockType } from '@shared/types'

const planToolBlock: ToolCallBlockType = {
  type: 'tool-call',
  toolCallId: 'plan-update',
  toolName: 'update_plan',
  args: {
    explanation: '计划卡片复用原 update_plan 渲染器。',
    plan: [
      { step: '完成业务组件拆分', status: 'completed' },
      { step: '补组件库 fixture', status: 'in_progress' },
    ],
  },
  result: {
    explanation: '计划卡片复用原 update_plan 渲染器。',
    plan: [
      { step: '完成业务组件拆分', status: 'completed' },
      { step: '补组件库 fixture', status: 'in_progress' },
    ],
  },
}

const items: SessionStickyDockItem[] = [
  {
    id: 'plan-update',
    createdAt: Date.now(),
    content: <ToolCallBlock block={planToolBlock} compact />,
  },
]

export function SessionStickyDockExample() {
  return <SessionStickyDock items={items} />
}
`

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
  'session-sticky-dock': [
    {
      id: 'session-sticky-dock-fixture',
      label: 'Fixture: session notices dock',
      node: <SessionStickyDockExample />,
      code: sessionStickyDockExampleCode,
    },
  ],
}
