import type { ReactElement } from 'react'
import { Badge, Button, Inline, Panel, Stack } from '@/components/ui'
import { useI18n } from '@/i18n'
import type { ComponentLibraryEntry } from '@/features/componentLibrary/models/componentLibraryTypes'

function useIsChinese(): boolean {
  return useI18n().locale === 'zh-CN'
}

function MainWindowDomainExamples(): ReactElement {
  const isZh = useIsChinese()

  return (
    <Panel variant="muted">
      <Stack gap="sm">
        <Inline gap="sm" wrap="wrap">
          <Badge variant="secondary">{isZh ? '主窗口' : 'Main window'}</Badge>
          <Badge variant="outline">--ui-*</Badge>
        </Inline>
        <Inline gap="sm" wrap="wrap">
          <Button type="button" size="sm" variant="outline">
            {isZh ? '审阅' : 'Review'}
          </Button>
          <Button type="button" size="sm">
            {isZh ? '应用' : 'Apply'}
          </Button>
        </Inline>
      </Stack>
    </Panel>
  )
}

function EditorDomainExamples(): ReactElement {
  const isZh = useIsChinese()

  return (
    <div data-library-editor-sample>
      <div data-library-editor-toolbar>
        <span>main.tsx</span>
        <span>{isZh ? 'Git：3 个文件' : 'Git: 3 files'}</span>
      </div>
      <div data-library-editor-body>
        <span>src/renderer</span>
        <strong>ComponentLibraryPage.tsx</strong>
        <span>styles/features/componentLibrary/ComponentLibraryPage.module.css</span>
      </div>
    </div>
  )
}

export const visualDomainEntries: ComponentLibraryEntry[] = [
  {
    id: 'main-window-domain',
    name: 'Main Window Domain',
    layer: 'Visual',
    status: 'ready',
    domain: 'Chat / Settings / Shell',
    source: 'index.css --ui-*',
    usage: 'Use as the default product surface: calm density, soft panels, shared UI tokens.',
    avoid: 'Avoid importing workbench-only tokens into chat, settings or shell components.',
    examples: [{ id: 'main-window-preview', label: 'Surface', node: <MainWindowDomainExamples /> }],
  },
  {
    id: 'editor-domain',
    name: 'Editor Domain',
    layer: 'Visual',
    status: 'planned',
    domain: 'Workbench',
    source: 'WorkbenchPage.module.css --workbench-*',
    usage: 'Use for IDE-like dense surfaces, file trees, editor tabs, Git diff and terminal areas.',
    avoid: 'Avoid creating a second behavior stack; adapt shared UI through scope and variants.',
    examples: [{ id: 'editor-preview', label: 'Surface', node: <EditorDomainExamples /> }],
  },
]
