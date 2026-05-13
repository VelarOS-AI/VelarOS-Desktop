import { useState, type ReactElement } from 'react'
import { RightToolStrip } from '@/features/workbench/components/chrome/RightToolStrip'
import { StatusBar } from '@/features/workbench/components/chrome/StatusBar'
import { EditorBreadcrumbBar } from '@/features/workbench/components/editor/EditorBreadcrumbBar'
import { Stack } from '@velaros/ui-foundation'
import type { ComponentLibraryEntry } from '@/features/componentLibrary/models/componentLibraryTypes'

function WorkbenchChromeExample(): ReactElement {
  const [activeTool, setActiveTool] = useState<'outline' | 'actions' | null>('actions')

  return (
    <div data-library-workbench-shell>
      <Stack gap="sm">
        <EditorBreadcrumbBar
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
          <RightToolStrip activeTool={activeTool} onToggleTool={setActiveTool} />
        </div>
        <StatusBar
          projectName="VelarOS-Desktop"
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
    avoid: 'Do not use workbench-scoped chrome in chat, settings or shell surfaces.',
    examples: [
      {
        id: 'workbench-chrome-fixture',
        label: 'Fixture: editor chrome',
        node: <WorkbenchChromeExample />,
      },
    ],
  },
]
