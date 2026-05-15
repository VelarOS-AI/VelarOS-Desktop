import type { ReactElement } from 'react'

import { Badge, Button, Inline, Panel, Stack } from '@velaros/ui-foundation'

import { useI18n } from '@/i18n/core/I18nProvider'

function useIsChinese(): boolean {
  return useI18n().locale === 'zh-CN'
}

export function MainWindowDomainExamples(): ReactElement {
  const isZh = useIsChinese()

  return (
    <Panel variant="muted">
      <Stack gap="sm">
        <Inline gap="sm" wrap="wrap">
          <Badge variant="secondary">{isZh ? '主窗口' : 'Main window'}</Badge>
          <Badge variant="outline">--ui-*</Badge>
        </Inline>
        <Inline gap="sm" wrap="wrap">
          <Button size="sm" variant="outline">
            {isZh ? '审阅' : 'Review'}
          </Button>
          <Button size="sm">{isZh ? '应用' : 'Apply'}</Button>
        </Inline>
      </Stack>
    </Panel>
  )
}

export function EditorDomainExamples(): ReactElement {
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
