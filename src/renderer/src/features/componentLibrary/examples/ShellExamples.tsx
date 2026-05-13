import type { ReactElement } from 'react'
import { SidebarPreview } from '@components/shell'
import { WorkspaceGitCommitControlPreview, WorkspaceSessionControlPreview } from '@components/business'
import { Inline } from '@velaros/ui-foundation'
import type { ComponentLibraryEntry } from '@/features/componentLibrary/models/componentLibraryTypes'

function SidebarExample(): ReactElement {
  return (
    <div data-library-shell-sample>
      <SidebarPreview />
    </div>
  )
}

function TopBarControlsExample(): ReactElement {
  return (
    <Inline gap="sm" wrap="wrap" justify="end">
      <WorkspaceSessionControlPreview />
      <WorkspaceGitCommitControlPreview branch="main" additions={24} deletions={8} changedFiles={2} />
    </Inline>
  )
}

export const shellComponentEntries: ComponentLibraryEntry[] = [
  {
    id: 'app-sidebar',
    name: 'App Sidebar',
    layer: 'Feature',
    status: 'ready',
    domain: 'Shell',
    source: '@components/shell',
    origin: 'components/shell/Sidebar',
    exampleMode: 'fixture',
    usage:
      'Use as the primary app navigation and session list shell; feature pages should not recreate its chrome.',
    avoid:
      'Do not duplicate navigation state or session row behavior outside the shell component family.',
    examples: [
      {
        id: 'app-sidebar-fixture',
        label: 'Fixture: expanded sidebar',
        node: <SidebarExample />,
      },
    ],
  },
  {
    id: 'top-bar-controls',
    name: 'Top Bar Controls',
    layer: 'Feature',
    status: 'ready',
    domain: 'Shell',
    source: '@components/shell',
    origin: 'components/shell/TopBar',
    exampleMode: 'fixture',
    usage:
      'Use for shell-level context controls such as workspace selection, Git status and page actions.',
    avoid: 'Do not place feature-local form controls in the global top bar.',
    examples: [
      {
        id: 'top-bar-controls-fixture',
        label: 'Fixture: workspace and Git controls',
        node: <TopBarControlsExample />,
      },
    ],
  },
]
