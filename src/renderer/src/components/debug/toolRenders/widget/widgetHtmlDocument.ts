import type {
  HtmlArtifactContentKind,
  HtmlArtifactDocumentOptions,
  HtmlArtifactRenderPatch,
} from '@velaros/html-artifacts'
import {
  buildHtmlArtifactDocument,
  buildHtmlArtifactShellDocument,
  inferHtmlArtifactContentKind,
} from '@velaros/html-artifacts'

import { WIDGET_DESIGN_CSS, WIDGET_SVG_FIT_CSS } from './widgetDesignCss'
import {
  WIDGET_MSG_ERROR,
  WIDGET_MSG_GENERIC,
  WIDGET_MSG_OPEN_LINK,
  WIDGET_MSG_PATCH,
  WIDGET_MSG_RENDER,
  WIDGET_MSG_RESIZE,
  WIDGET_MSG_SEND_PROMPT,
} from './widgetToolConstants'

const WIDGET_ROOT_ID = 'velaros-widget-root'
const WIDGET_BRIDGE_MESSAGES = {
  render: WIDGET_MSG_RENDER,
  patch: WIDGET_MSG_PATCH,
  resize: WIDGET_MSG_RESIZE,
  sendPrompt: WIDGET_MSG_SEND_PROMPT,
  openLink: WIDGET_MSG_OPEN_LINK,
  generic: WIDGET_MSG_GENERIC,
  error: WIDGET_MSG_ERROR,
} as const

export function getWidgetCodeLanguage(widgetCode: string): string {
  return inferHtmlArtifactContentKind(widgetCode) === 'svg' ? 'svg' : 'html'
}

function resolveWidgetBodyStyle(kind: HtmlArtifactContentKind): string {
  return kind === 'svg'
    ? 'margin:0;width:100%;min-height:100%;overscroll-behavior:contain;background:transparent;color:var(--color-text-primary);'
    : 'margin:0;padding:16px;overscroll-behavior:contain;font-family:var(--font-sans);background:transparent;color:var(--color-text-primary);'
}

function buildWidgetDocumentOptions(widgetCode: string): HtmlArtifactDocumentOptions {
  const contentKind = inferHtmlArtifactContentKind(widgetCode)

  return {
    contentKind,
    designCss: WIDGET_DESIGN_CSS,
    svgFitCss: WIDGET_SVG_FIT_CSS,
    bodyStyle: resolveWidgetBodyStyle(contentKind),
    bridgeMessages: WIDGET_BRIDGE_MESSAGES,
  }
}

export function buildWidgetHtml(
  widgetCode: string,
  patches: readonly HtmlArtifactRenderPatch[] = []
): string {
  return buildHtmlArtifactDocument(widgetCode, {
    ...buildWidgetDocumentOptions(widgetCode),
    initialPatches: patches,
  })
}

export function buildWidgetFrameShellHtml(widgetCode: string): string {
  return buildHtmlArtifactShellDocument({
    ...buildWidgetDocumentOptions(widgetCode),
    rootId: WIDGET_ROOT_ID,
  })
}
