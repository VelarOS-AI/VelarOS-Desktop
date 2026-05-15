import { Badge, Inline, Panel } from '@velaros/ui-foundation'

import {
  type ToolResultSummaryItem,
  ToolResultSummaryList,
  WorkspaceGitCommitControlPreview,
  WorkspaceSessionControlPreview,
} from '@components/business'
import type { ComponentLibraryExample } from '@/features/componentLibrary/models/componentLibraryTypes'
import { useI18n } from '@/i18n/core/I18nProvider'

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
      detail: 'bun run typecheck:web',
      detailTitle: 'bun run typecheck:web',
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
