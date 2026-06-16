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
  const stylesSource = readFileSync(WidgetStylesPath, 'utf8')
  const shellStyles = readCssBlock(stylesSource, '.shell')
  const headerStyles = readCssBlock(stylesSource, '.header')
  const bodyStyles = readCssBlock(stylesSource, '.body')

  assert.equal(existsSync(WidgetToolShellPath), true)
  const shellSource = readFileSync(WidgetToolShellPath, 'utf8')

  assert.match(renderSource, /<WidgetFrame/u)
  assert.match(renderSource, /<WidgetToolShell/u)
  assert.match(shellSource, /className=\{styles\.shell\}/u)
  assert.match(shellSource, /className=\{styles\.header\}/u)
  assert.match(shellSource, /className=\{styles\.title\}/u)
  assert.match(toolbarSource, /ArrowsClockwiseIcon/u)
  assert.match(toolbarSource, /\bCodeIcon\b/u)
  assert.match(toolbarSource, /CopyButton/u)
  assert.match(toolbarSource, /DownloadSimpleIcon/u)
  assert.match(toolbarSource, /\bonToggleCode\b/u)
  assert.match(toolbarSource, /\bonDownload\b/u)
  assert.match(renderSource, /\bshowCode\b/u)
  assert.match(renderSource, /\bwidgetCodeMarkdown\b/u)
  assert.match(renderSource, /downloadTextFile/u)
  assert.match(renderSource, /buildWidgetDownloadFilename/u)
  assert.match(renderSource, /\bCopyButton\b/u)
  assert.match(renderSource, /\bStreamdown\b/u)
  assert.match(renderSource, /buildStreamdownCodeFence/u)
  assert.match(htmlDocumentSource, /\bgetWidgetCodeLanguage\b/u)
  assert.match(renderSource, /styles\.codeSlot/u)
  assert.doesNotMatch(shellStyles, /\n\s*border:/u)
  assert.doesNotMatch(headerStyles, /\n\s*border-bottom:/u)
  assert.match(headerStyles, /background:/u)
  assert.match(headerStyles, /justify-content:\s*space-between/u)
  assert.match(headerStyles, /padding:\s*0\s+12px/u)
  assert.match(stylesSource, /\.title\s*\{[\s\S]*?font-size:\s*var\(--ui-font-body-md\)/u)
  assert.match(bodyStyles, /padding:\s*0/u)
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
