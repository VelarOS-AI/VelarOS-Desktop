import { type ReactElement, useMemo } from 'react'
import pptxWorkerUrl from '@file-viewer/pptx/worker/pptx.worker.js?url'
import FileViewer, { type ViewerOptions } from '@file-viewer/react'
import { presentationRenderer } from '@file-viewer/renderer-presentation'
import { spreadsheetRenderer } from '@file-viewer/renderer-spreadsheet'
import { wordRenderer } from '@file-viewer/renderer-word'

import { useWorkbenchI18n } from '@velaros/workbench/i18n'
import type { WorkbenchLightEditorTab } from '@velaros/workbench/types/workbenchTypes'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

// 各渲染器公开的 target 是 HTMLDivElement，但 core 的聚合入口仍声明为 HTMLElement。
// 运行时容器确实由 React 的 div 提供，这里只在第三方包的泛型边界收窄一次。
const OFFICE_RENDERERS = [
  wordRenderer,
  spreadsheetRenderer,
  presentationRenderer,
] as unknown as NonNullable<ViewerOptions['renderers']>

interface WorkbenchOfficeFilePanelProps {
  tab: WorkbenchLightEditorTab
}

export function WorkbenchOfficeFilePanel({
  tab,
}: WorkbenchOfficeFilePanelProps): ReactElement {
  const { locale, t } = useWorkbenchI18n()
  const preview = tab.officePreview

  const options = useMemo<ViewerOptions>(
    () => ({
      theme: 'light',
      locale,
      styleIsolation: 'shadow',
      rendererMode: 'replace',
      renderers: OFFICE_RENDERERS,
      fit: {
        mode: 'contain',
        resize: 'always',
        padding: 16,
      },
      ui: { density: 'compact' },
      toolbar: {
        search: true,
        zoom: true,
        download: false,
        print: false,
        exportHtml: false,
        theme: false,
        position: 'bottom-right',
      },
      docx: {
        worker: false,
        progressive: true,
        visualPagination: true,
      },
      spreadsheet: {
        worker: false,
        resizableColumns: true,
        resizableRows: true,
      },
      presentation: {
        workerUrl: pptxWorkerUrl,
        workerType: 'classic',
      },
    }),
    [locale]
  )

  if (!preview) return <></>

  return (
    <FileViewer
      className={styles.officePreviewViewer}
      buffer={preview.buffer}
      filename={tab.path}
      type={preview.kind}
      size={tab.size}
      options={options}
      aria-label={t('workbench.lightPreviewTabTitle', { file: tab.path })}
    />
  )
}
