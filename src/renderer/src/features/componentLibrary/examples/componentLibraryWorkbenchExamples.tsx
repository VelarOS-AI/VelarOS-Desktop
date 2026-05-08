import { useState, type ReactElement } from 'react'
import { WorkbenchRightToolStrip } from '@/features/workbench/components/chrome/WorkbenchRightToolStrip'
import { WorkbenchStatusBar } from '@/features/workbench/components/chrome/WorkbenchStatusBar'
import { WorkbenchEditorBreadcrumbBar } from '@/features/workbench/components/editor/WorkbenchEditorBreadcrumbBar'
import { Stack } from '@/components/ui'
import type { ComponentLibraryEntry } from '@/features/componentLibrary/models/componentLibraryTypes'

function WorkbenchChromeExample(): ReactElement {
  const [activeTool, setActiveTool] = useState<'outline' | 'problems' | 'actions' | null>('actions')

  return (
    <div data-library-workbench-shell>
      <Stack gap="sm">
        <WorkbenchEditorBreadcrumbBar
          selectedFilePath="/Users/mac/VelarOS-Desktop/src/App.tsx"
          breadcrumbItems={[
            {
              id: 'root',
              label: 'VelarOS-Desktop',
              path: '/Users/mac/VelarOS-Desktop',
              kind: 'root',
            },
            {
              id: 'src',
              label: 'src',
              path: '/Users/mac/VelarOS-Desktop/src',
              kind: 'directory',
            },
            {
              id: 'app',
              label: 'App.tsx',
              path: '/Users/mac/VelarOS-Desktop/src/App.tsx',
              kind: 'file',
            },
          ]}
          onSelectOpenFile={() => undefined}
          onOpenDirectory={() => undefined}
          onRevealSelectedFile={() => undefined}
        />
        <div data-library-workbench-strip>
          <WorkbenchRightToolStrip activeTool={activeTool} onToggleTool={setActiveTool} />
        </div>
        <WorkbenchStatusBar
          selectedFilePath="src/App.tsx"
          cursorPosition={{ line: 128, column: 16 }}
          hasUnsavedChanges
          isSavingFile={false}
          openFileCount={4}
          commandStatusLabel="Shell ready"
        />
      </Stack>
    </div>
  )
}

export const workbenchComponentEntries: ComponentLibraryEntry[] = [
  {
    id: 'workbench-chrome',
    name: 'Workbench Chrome',
    layer: 'Feature',
    status: 'ready',
    domain: 'Workbench',
    source: '@/features/workbench/components',
    origin: 'features/workbench/components/chrome',
    exampleMode: 'fixture',
    usage:
      'Use workbench chrome components for editor breadcrumbs, tool strips and status summaries inside the IDE-like surface.',
    avoid:
      'Do not use workbench-scoped chrome in chat, settings or shell surfaces.',
    examples: [
      {
        id: 'workbench-chrome-fixture',
        label: 'Fixture: editor chrome',
        node: <WorkbenchChromeExample />,
      },
    ],
  },
]
