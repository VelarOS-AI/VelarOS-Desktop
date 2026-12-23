/**
 * Office 文档的内嵌预览视图（docx / xlsx / pptx）。只依赖三方包 @file-viewer/*。
 * 本文件是 lazy chunk 目标：@file-viewer 重依赖不进主包。
 */
// 原生 PPTX 将图表运行时拆成可选能力；随 Office 懒加载入口注册，避免图表静默留白。
import '@file-viewer/capability-pptx-charts'

import { type ReactElement, useMemo } from 'react'
// type-only 引聚合入口的契约类型(五个 @file-viewer 直接依赖的同版本传递包,构建期全擦除)。
import type {
  FileRenderHandler,
  FileViewerRenderedInstance,
  FileViewerRendererPlugin,
} from '@file-viewer/core'
import pptxWorkerUrl from '@file-viewer/pptx/worker/pptx.worker.js?url'
import FileViewer, { type ViewerOptions } from '@file-viewer/react'
import { presentationRenderer } from '@file-viewer/renderer-presentation'
import { spreadsheetRenderer } from '@file-viewer/renderer-spreadsheet'
import { renderFileViewerWordDocx, wordRenderer } from '@file-viewer/renderer-word'

import { AppError } from '@velaros-ai/velaros/core/error'

import { useI18n } from '@/i18n/core/I18nContext'

import type { CodeViewerPreviewRendererProps } from '../codeViewerPreviewRegistry'

import { resolveOfficePreviewKind } from './officePreviewShared'

import styles from '@/styles/features/CodeViewer.module.css'
import docxStyles from '@/styles/features/DocxPreview.css?inline'

// 各渲染器公开的 target 是 HTMLDivElement,但 core 的聚合入口声明为 HTMLElement。
// 运行时容器确实由 React 的 div 提供:在第三方泛型边界逐元素做一次 Target 放宽
// (Div→Element,Rendered 不变),之后是普通赋值——不走 §12.5 禁绝的 unknown 跳板。
type OfficeElementRendererPlugin = FileViewerRendererPlugin<
  FileRenderHandler<FileViewerRenderedInstance, HTMLElement>
>

// 文档在独立的 Shadow DOM 中，样式随渲染目标一起释放。
const renderDocx: typeof renderFileViewerWordDocx = async (buffer, target, type, context) => {
  const instance = await renderFileViewerWordDocx(buffer, target, type, context)
  const style = target.ownerDocument.createElement('style')
  style.textContent = docxStyles
  target.append(style)
  return instance
}

const OFFICE_RENDERERS: NonNullable<ViewerOptions['renderers']> = [
  {
    ...wordRenderer,
    handlers: wordRenderer.handlers?.map((entry) =>
      entry.handler === renderFileViewerWordDocx ? { ...entry, handler: renderDocx } : entry
    ),
  },
  spreadsheetRenderer,
  presentationRenderer,
].map((renderer) => renderer as OfficeElementRendererPlugin)

export function OfficeFileViewer({ file }: CodeViewerPreviewRendererProps): ReactElement {
  const { locale } = useI18n()
  const kind = resolveOfficePreviewKind(file.path, file.mediaType)
  // IPC 结构化克隆来的字节可能挂在共享 buffer 片段上,复制一份拿到独占 ArrayBuffer。
  const buffer = useMemo(() => new Uint8Array(file.data).buffer, [file.data])

  const options = useMemo<ViewerOptions>(
    () => ({
      theme: 'light',
      locale,
      styleIsolation: 'shadow',
      rendererMode: 'replace',
      renderers: OFFICE_RENDERERS,
      // Word 已按页宽响应容器变化，避免外层重复按整页缩放。
      fit: kind === 'docx' ? undefined : { mode: 'contain', resize: 'always', padding: 16 },
      toolbar: false,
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
    [kind, locale]
  )

  // 注册表按扩展名/mediaType 命中后才会走到这里;判不出 kind 属于装配矛盾,
  // 抛错交给 CodeViewerPreviewPane 的错误边界落降级卡。
  if (!kind) throw new AppError('VALIDATION', `不是可预览的 office 文件: ${file.path}`)

  return (
    <FileViewer
      className={styles.previewViewer}
      buffer={buffer}
      filename={file.label}
      type={kind}
      size={file.size}
      options={options}
      aria-label={file.label}
    />
  )
}

export default OfficeFileViewer
