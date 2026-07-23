import { type ReactElement, useState } from 'react'

import { Stack } from '@velaros/ui/primitives/layout/Stack'

import {
  RightToolStrip,
  type RightToolWindow,
} from '@/features/workbench/components/chrome/RightToolStrip'
import { StatusBar } from '@/features/workbench/components/chrome/StatusBar'
import { EditorBreadcrumbBar } from '@/features/workbench/components/editor/EditorBreadcrumbBar'

export function WorkbenchChromeExample(): ReactElement {
  const [activeTool, setActiveTool] = useState<Nullable<RightToolWindow>>('chat')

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
          isIndexingProject={false}
          projectAiIndexStatus={null}
          projectAiIndexSkipped={false}
          codeGraphAvailable={false}
        />
      </Stack>
    </div>
  )
}
