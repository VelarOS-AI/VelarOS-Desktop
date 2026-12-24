// 原生 PPTX 将图表运行时拆成可选能力；随 Office 懒加载入口注册，避免图表静默留白。
import '@file-viewer/capability-pptx-charts'
import { isString } from '@velaros-ai/velaros/core'

import { Component, type ReactElement, type ReactNode, useMemo } from 'react'
import { createRoot } from 'react-dom/client'
// type-only 引聚合入口的契约类型(五个 @file-viewer 直接依赖的同版本传递包,构建期全擦除)。
import type {
  FileRenderHandler,
  FileViewerRenderedInstance,
  FileViewerRendererPlugin,
} from '@file-viewer/core'
import pptxWorkerSource from '@file-viewer/pptx/worker/pptx.worker.js?raw'
import FileViewer, { type ViewerOptions } from '@file-viewer/react'
import { presentationRenderer } from '@file-viewer/renderer-presentation'
import { spreadsheetRenderer } from '@file-viewer/renderer-spreadsheet'
import { renderFileViewerWordDocx, wordRenderer } from '@file-viewer/renderer-word'

import docxStyles from '../../../../styles/features/DocxPreview.css?inline'

interface OfficeDocument {
  readonly kind: 'docx' | 'xlsx' | 'pptx'
  readonly locale: 'zh-CN' | 'en-US'
  readonly label: string
  readonly buffer: ArrayBuffer
}

const pptxWorkerUrl = URL.createObjectURL(new Blob([pptxWorkerSource], { type: 'text/javascript' }))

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

function OfficeFileViewer({ kind, buffer, locale, label }: OfficeDocument): ReactElement {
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

  return (
    <FileViewer
      className="viewer"
      buffer={buffer}
      filename={label}
      type={kind}
      size={buffer.byteLength}
      options={options}
      aria-label={label}
    />
  )
}

class PreviewBoundary extends Component<
  { children: ReactNode; onFailure(): void },
  { failed: boolean }
> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch() {
    this.props.onFailure()
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

const root = createRoot(document.getElementById('root')!)
window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== parent || parent === window) return
  const value = event.data
  if (
    value?.type !== 'velaros:office-preview' ||
    !(value.buffer instanceof ArrayBuffer) ||
    value.buffer.byteLength > 100 * 1024 * 1024 ||
    !isString(value.label) ||
    !['docx', 'xlsx', 'pptx'].includes(value.kind) ||
    !['zh-CN', 'en-US'].includes(value.locale)
  )
    return
  const onFailure = () => parent.postMessage({ type: 'velaros:office-preview-failed' }, '*')
  root.render(
    <PreviewBoundary onFailure={onFailure}>
      <OfficeFileViewer {...value} />
    </PreviewBoundary>
  )
})
