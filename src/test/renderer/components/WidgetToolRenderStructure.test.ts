/**
 * @test-meta
 * title: Widget 工具渲染结构
 * summary: 渲染层 · Widget 工具渲染默认展开，标题在左上角，并保留源码切换。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { test } from 'bun:test'

const WidgetToolRenderPath = resolve(
  'src/renderer/src/components/debug/toolRenders/widget/WidgetToolRender.tsx'
)
const WidgetToolbarSectionPath = resolve(
  'src/renderer/src/components/debug/toolRenders/widget/WidgetToolbarSection.tsx'
)
const WidgetToolShellPath = resolve(
  'src/renderer/src/components/debug/toolRenders/widget/WidgetToolShell.tsx'
)
const WidgetHtmlDocumentPath = resolve(
  'src/renderer/src/components/debug/toolRenders/widget/widgetHtmlDocument.ts'
)
const HtmlArtifactsShellPath = resolve('packages/html-artifacts/src/shell.ts')
const WidgetFramePath = resolve(
  'src/renderer/src/components/debug/toolRenders/widget/WidgetFrame.tsx'
)
const HtmlArtifactBlockPath = resolve(
  'src/renderer/src/components/chat/conversation/artifacts/HtmlArtifactBlock.tsx'
)
const HtmlArtifactSourceCodePath = resolve(
  'src/renderer/src/components/chat/conversation/artifacts/HtmlArtifactSourceCode.tsx'
)
const WidgetConstantsPath = resolve(
  'src/renderer/src/components/debug/toolRenders/widget/widgetToolConstants.ts'
)
const WidgetStylesPath = resolve(
  'src/renderer/src/styles/components/debug/toolRenders/widget/WidgetToolRender.module.css'
)
const AssistantMessageSegmentsPath = resolve(
  'src/renderer/src/components/chat/conversation/bubbles/AssistantMessageSegments.tsx'
)

function readCssBlock(source: string, selector: string): string {
  const escapedSelector = selector.replaceAll('.', '\\.')
  const match = new RegExp(`${escapedSelector}\\s*\\{([\\s\\S]*?)\\n\\}`, 'u').exec(source)
  assert.ok(match)
  return match[1] ?? ''
}

test('WidgetToolRender renders inline with a top-left title and source toggle', () => {
  const renderSource = readFileSync(WidgetToolRenderPath, 'utf8')
  const toolbarSource = readFileSync(WidgetToolbarSectionPath, 'utf8')
  const htmlDocumentSource = readFileSync(WidgetHtmlDocumentPath, 'utf8')
  const htmlArtifactsShellSource = readFileSync(HtmlArtifactsShellPath, 'utf8')
  const frameSource = readFileSync(WidgetFramePath, 'utf8')
  const htmlArtifactBlockSource = readFileSync(HtmlArtifactBlockPath, 'utf8')
  const htmlArtifactSourceCodeSource = readFileSync(HtmlArtifactSourceCodePath, 'utf8')
  const constantsSource = readFileSync(WidgetConstantsPath, 'utf8')
  const stylesSource = readFileSync(WidgetStylesPath, 'utf8')
  const shellStyles = readCssBlock(stylesSource, '.shell')
  const headerStyles = readCssBlock(stylesSource, '.header')
  const bodyStyles = readCssBlock(stylesSource, '.body')
  const frameHostStyles = readCssBlock(stylesSource, '.frameHost')
  const frameStyles = readCssBlock(stylesSource, '.frame')
  const codeSourceStyles = readCssBlock(stylesSource, '.codeSource')
  const codeTokenTagStyles = readCssBlock(stylesSource, '.codeTokenTag')
  const codeTokenAttrStyles = readCssBlock(stylesSource, '.codeTokenAttr')
  const codeTokenStringStyles = readCssBlock(stylesSource, '.codeTokenString')
  const codeTokenStylePropertyStyles = readCssBlock(stylesSource, '.codeTokenStyleProperty')
  const codeTokenScriptKeywordStyles = readCssBlock(stylesSource, '.codeTokenScriptKeyword')

  assert.equal(existsSync(WidgetToolShellPath), true)
  const shellSource = readFileSync(WidgetToolShellPath, 'utf8')

  assert.match(renderSource, /<WidgetFrame/u)
  assert.match(renderSource, /<WidgetToolShell/u)
  assert.match(shellSource, /className=\{styles\.shell\}/u)
  assert.match(shellSource, /rootRef/u)
  assert.match(shellSource, /ref=\{rootRef\}/u)
  assert.match(shellSource, /className=\{styles\.header\}/u)
  assert.match(shellSource, /className=\{styles\.title\}/u)
  assert.match(toolbarSource, /ArrowsClockwiseIcon/u)
  assert.match(toolbarSource, /\bCodeIcon\b/u)
  assert.match(toolbarSource, /\bCopyIcon\b/u)
  assert.match(toolbarSource, /\bCheckIcon\b/u)
  assert.match(toolbarSource, /navigator\.clipboard\.writeText\(copyValue\)/u)
  assert.doesNotMatch(toolbarSource, /CopyButton/u)
  assert.doesNotMatch(toolbarSource, /velar-copy-button/u)
  assert.match(toolbarSource, /DownloadSimpleIcon/u)
  assert.match(toolbarSource, /\bonToggleCode\b/u)
  assert.match(toolbarSource, /\bonDownload\b/u)
  assert.match(renderSource, /\bshowCode\b/u)
  assert.doesNotMatch(renderSource, /\bwidgetCodeMarkdown\b/u)
  assert.match(renderSource, /downloadTextFile/u)
  assert.match(renderSource, /buildWidgetDownloadFilename/u)
  assert.doesNotMatch(renderSource, /\bCopyButton\b/u)
  assert.doesNotMatch(renderSource, /\bStreamdown\b/u)
  assert.doesNotMatch(renderSource, /buildStreamdownCodeFence/u)
  assert.match(renderSource, /HtmlArtifactSourceCode/u)
  assert.match(renderSource, /<WidgetFrame[\s\S]*fitViewportWidth/u)
  assert.match(htmlArtifactSourceCodeSource, /tokenizeHtmlArtifactSource/u)
  assert.match(htmlArtifactSourceCodeSource, /htmlArtifactCodeTokenizer/u)
  assert.match(htmlArtifactSourceCodeSource, /className=\{styles\.codeSource\}/u)
  assert.match(htmlArtifactSourceCodeSource, /styles\[`codeToken\$\{token\.kind\}`\]/u)
  assert.match(htmlDocumentSource, /\bgetWidgetCodeLanguage\b/u)
  assert.match(htmlDocumentSource, /buildWidgetFrameShellHtml/u)
  assert.match(htmlDocumentSource, /@velaros\/html-artifacts/u)
  assert.match(htmlDocumentSource, /buildHtmlArtifactShellDocument/u)
  assert.match(htmlArtifactsShellSource, /patchChildren/u)
  assert.match(htmlArtifactsShellSource, /applyPatch/u)
  assert.match(frameSource, /postMessage/u)
  assert.match(frameSource, /WIDGET_MSG_RENDER/u)
  assert.match(frameSource, /WIDGET_MSG_PATCH/u)
  assert.match(frameSource, /@velaros\/html-artifacts/u)
  assert.match(frameSource, /normalizeHtmlArtifactExternalUrl/u)
  assert.match(frameSource, /resolveHtmlArtifactFrameFit/u)
  assert.match(frameSource, /frameFitRef/u)
  assert.match(frameSource, /maxFrameWidthRef/u)
  assert.match(frameSource, /readFrameMaxWidth/u)
  assert.match(frameSource, /\bnaturalWidth\b/u)
  assert.match(frameSource, /\bcontentWidth\b/u)
  assert.match(frameSource, /\bpatchType\b/u)
  assert.match(frameSource, /\bpatchId\b/u)
  assert.match(frameSource, /\bphase\b/u)
  assert.match(frameSource, /\bprotocolText\b/u)
  assert.match(frameSource, /\bartifactId\b/u)
  assert.match(frameSource, /\bsizeLockReady\b/u)
  assert.match(frameSource, /normalizeHtmlArtifactExternalUrl\(url\)/u)
  assert.match(frameSource, /\bframeFitFinalizedRef\b/u)
  assert.match(frameSource, /\bscheduleFrameFitFinalization\b/u)
  assert.match(frameSource, /\bclearFrameFitFinalization\b/u)
  assert.match(frameSource, /\bfitViewportWidth\b/u)
  assert.match(frameSource, /preferViewportWidth:\s*fitViewportWidth/u)
  assert.match(htmlArtifactBlockSource, /protocolText=\{block\.protocolText \?\? artifactHtml\}/u)
  assert.match(htmlArtifactBlockSource, /sizeLockReady=\{!block\.isStreaming\}/u)
  assert.match(htmlArtifactBlockSource, /fitViewportWidth/u)
  assert.match(htmlArtifactBlockSource, /rootRef=\{shellRef\}/u)
  assert.match(htmlArtifactBlockSource, /captureScrollAnchor\(\)/u)
  assert.match(htmlArtifactBlockSource, /useLayoutEffect/u)
  assert.match(htmlArtifactBlockSource, /resolveHtmlArtifactScrollContainer/u)
  assert.match(htmlArtifactBlockSource, /applyHtmlArtifactScrollDelta/u)
  assert.match(htmlArtifactBlockSource, /restoreHtmlArtifactScrollAnchor/u)
  assert.match(htmlArtifactBlockSource, /AutoScrollSuspendEventName/u)
  assert.match(htmlArtifactBlockSource, /dispatchHtmlArtifactAutoScrollSuspend/u)
  assert.match(htmlArtifactBlockSource, /useTimerScope\('HtmlArtifactBlock'\)/u)
  assert.match(htmlArtifactBlockSource, /timers\.nextFrame/u)
  assert.match(htmlArtifactBlockSource, /animationFrameLease\.cancel\(\)/u)
  assert.doesNotMatch(htmlArtifactBlockSource, /requestAnimationFrame/u)
  assert.doesNotMatch(htmlArtifactBlockSource, /cancelAnimationFrame/u)
  assert.match(htmlArtifactBlockSource, /HtmlArtifactSourceCode/u)
  assert.doesNotMatch(htmlArtifactBlockSource, /<Streamdown/u)
  assert.doesNotMatch(htmlArtifactBlockSource, /buildStreamdownCodeFence/u)
  assert.doesNotMatch(htmlArtifactBlockSource, /codeCopyButton/u)
  assert.doesNotMatch(htmlArtifactBlockSource, /<CopyButton/u)
  assert.match(constantsSource, /WIDGET_MSG_RENDER/u)
  assert.match(constantsSource, /WIDGET_MSG_PATCH/u)
  assert.match(constantsSource, /WIDGET_IFRAME_SANDBOX\s*=\s*'allow-scripts'/u)
  assert.doesNotMatch(constantsSource, /allow-same-origin/u)
  assert.doesNotMatch(renderSource, /styles\.codeSlot/u)
  assert.doesNotMatch(renderSource, /styles\.codeCopyButton/u)
  assert.doesNotMatch(renderSource, /styles\.codeStreamdown/u)
  assert.doesNotMatch(shellStyles, /\n\s*border:/u)
  assert.doesNotMatch(headerStyles, /\n\s*border-bottom:/u)
  assert.match(headerStyles, /background:/u)
  assert.match(headerStyles, /justify-content:\s*space-between/u)
  assert.match(headerStyles, /padding:\s*0\s+12px/u)
  assert.match(stylesSource, /\.title\s*\{[\s\S]*?font-size:\s*var\(--ui-font-body-md\)/u)
  assert.match(bodyStyles, /padding:\s*0/u)
  assert.match(frameHostStyles, /overflow:\s*hidden/u)
  assert.match(frameStyles, /transform-origin:\s*top left/u)
  assert.match(codeSourceStyles, /white-space:\s*pre/u)
  assert.match(codeSourceStyles, /overflow:\s*auto/u)
  assert.match(codeSourceStyles, /max-height:\s*520px/u)
  assert.match(codeTokenTagStyles, /color:/u)
  assert.match(codeTokenAttrStyles, /color:/u)
  assert.match(codeTokenStringStyles, /color:/u)
  assert.match(codeTokenStylePropertyStyles, /color:/u)
  assert.match(codeTokenScriptKeywordStyles, /color:/u)
  assert.doesNotMatch(renderSource, /CollapsibleBlockFrame/u)
  assert.doesNotMatch(renderSource, /widgetExpand/u)
  assert.doesNotMatch(renderSource, /widgetCollapse/u)
})

test('show_widget renders outside processed activity disclosure wrappers', () => {
  const source = readFileSync(AssistantMessageSegmentsPath, 'utf8')

  assert.match(source, /shouldRenderOutsideProcessedActivityDisclosure/u)
  assert.match(source, /isToolActivitySummaryExcludedToolCall/u)
  assert.match(source, /flushProcessedActivityDisclosure/u)
})
