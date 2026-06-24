/**
 * @test-meta
 * title: 聊天命令控制台浮层
 * summary: 渲染层 · 命令控制台：验证默认居中显示，并且头部不再展示命令计数徽标或标题图标。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererRoot = resolve(TestDir, '../../../renderer/src')

function readRendererFile(path: string): string {
  return readFileSync(resolve(RendererRoot, path), 'utf8')
}

function sliceCssBlock(source: string, marker: string): string {
  const start = source.indexOf(marker)
  assert.notEqual(start, -1, `expected CSS block marker to exist: ${marker}`)

  const braceStart = source.indexOf('{', start)
  assert.notEqual(braceStart, -1, `expected CSS block to open: ${marker}`)

  let depth = 0
  for (let index = braceStart; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1
    if (source[index] === '}') {
      depth -= 1
      if (depth === 0) return source.slice(start, index + 1)
    }
  }

  assert.fail(`expected CSS block to close: ${marker}`)
}

test('command console panel defaults to the screen center', () => {
  const styles = readRendererFile('styles/features/chat/ChatCommandConsole.module.css')
  const panelBlock = sliceCssBlock(styles, '.panel')

  assert.match(panelBlock, /top:\s*50%\s*;/u)
  assert.match(panelBlock, /left:\s*50%\s*;/u)
  assert.match(panelBlock, /transform:\s*translate\(-50%,\s*-50%\)\s*;/u)
  assert.doesNotMatch(panelBlock, /right:\s*1\.5rem\s*;/u)
  assert.doesNotMatch(styles, /\.panel\s*\{[\s\S]*?right:/u)
})

test('command console header keeps only title and close action', () => {
  const source = readRendererFile('features/chat/surfaces/ChatCommandConsoleSurface.tsx')
  const styles = readRendererFile('styles/features/chat/ChatCommandConsole.module.css')
  const headerBlock = sliceCssBlock(styles, '.panelHeader')
  const headerActions = source.match(
    /<div className=\{styles\.panelHeaderActions\}>(?<body>[\s\S]*?)<\/div>/u
  )?.groups?.body
  const panelTitle = source.match(
    /<div className=\{styles\.panelTitle\}>(?<body>[\s\S]*?)<\/div>/u
  )?.groups?.body

  assert.match(headerBlock, /px-3/u)
  assert.match(headerBlock, /py-2/u)
  assert.doesNotMatch(headerBlock, /px-4/u)
  assert.doesNotMatch(headerBlock, /py-3/u)
  assert.ok(panelTitle)
  assert.doesNotMatch(panelTitle, /TerminalWindowIcon/u)
  assert.doesNotMatch(styles, /\.panelTitle\s+svg/u)
  assert.ok(headerActions)
  assert.doesNotMatch(headerActions, /entries\.length/u)
  assert.doesNotMatch(headerActions, /panelCount/u)
  assert.doesNotMatch(source, /className=\{styles\.panelCount\}/u)
})

test('command console command rows stay one line and use tone background for status', () => {
  const source = readRendererFile('features/chat/surfaces/ChatCommandConsoleSurface.tsx')
  const styles = readRendererFile('styles/features/chat/ChatCommandConsole.module.css')
  const titleLabelBlock = sliceCssBlock(
    styles,
    '.commandCard :global(.velar-tool-disclosure-card-title-label)'
  )
  const commandCardBlock = sliceCssBlock(styles, '.commandCard')
  const disclosureSummaryMainBlock = sliceCssBlock(
    styles,
    '.commandCard :global(.velar-disclosure-summary-main)'
  )
  const disclosureCopyBlock = sliceCssBlock(
    styles,
    '.commandCard :global(.velar-disclosure-copy)'
  )
  const disclosureTitleBlock = sliceCssBlock(
    styles,
    '.commandCard :global(.velar-disclosure-title)'
  )
  const titleRowBlock = sliceCssBlock(
    styles,
    '.commandCard :global(.velar-tool-disclosure-card-title-row)'
  )
  const commandTitleBlock = sliceCssBlock(styles, '.commandTitle')

  assert.match(source, /statusTone=\{tone\}/u)
  assert.match(source, /<span className=\{styles\.commandTitle\} title=\{titleText\}>/u)
  assert.doesNotMatch(source, /statusIcon=\{/u)
  assert.doesNotMatch(source, /data-running=/u)
  assert.doesNotMatch(source, /runningDot/u)
  assert.doesNotMatch(source, /subtitle=\{/u)
  assert.doesNotMatch(source, /getStatusIcon/u)
  assert.doesNotMatch(source, /getStatusLabel/u)
  assert.doesNotMatch(source, /inferCommandPurpose/u)
  assert.doesNotMatch(source, /summarizeOutput/u)
  assert.doesNotMatch(source, /className=\{styles\.purpose\}/u)
  assert.doesNotMatch(source, /className=\{styles\.summary\}/u)
  assert.doesNotMatch(source, /statusBadge/u)

  assert.match(commandCardBlock, /border-radius:\s*var\(--ui-radius-control\)/u)
  assert.match(disclosureSummaryMainBlock, /flex:\s*1\s+1\s+auto/u)
  assert.match(disclosureSummaryMainBlock, /min-width:\s*0/u)
  assert.match(disclosureCopyBlock, /flex:\s*1\s+1\s+auto/u)
  assert.match(disclosureCopyBlock, /overflow:\s*hidden/u)
  assert.match(disclosureTitleBlock, /max-width:\s*100%/u)
  assert.match(disclosureTitleBlock, /overflow:\s*hidden/u)
  assert.match(titleLabelBlock, /truncate/u)
  assert.match(titleLabelBlock, /flex:\s*1\s+1\s+auto/u)
  assert.match(titleLabelBlock, /white-space:\s*nowrap/u)
  assert.match(titleLabelBlock, /overflow:\s*hidden/u)
  assert.match(titleRowBlock, /flex:\s*1\s+1\s+auto/u)
  assert.match(titleRowBlock, /white-space:\s*nowrap/u)
  assert.match(titleRowBlock, /overflow:\s*hidden/u)
  assert.match(commandTitleBlock, /truncate/u)
  assert.match(commandTitleBlock, /max-width:\s*100%/u)
  assert.doesNotMatch(styles, /\.purpose\s*\{/u)
  assert.doesNotMatch(styles, /\.summary\s*\{/u)
  assert.doesNotMatch(styles, /\.statusBadge\s*\{/u)
  assert.doesNotMatch(styles, /\.runningDot\s*\{/u)
  assert.doesNotMatch(styles, /\[data-running=['"]true['"]\]/u)
})

test('command console supports bottom human command input with source-specific icons', () => {
  const source = readRendererFile('features/chat/surfaces/ChatCommandConsoleSurface.tsx')
  const chatPage = readRendererFile('pages/ChatPage.tsx')
  const styles = readRendererFile('styles/features/chat/ChatCommandConsole.module.css')
  const inputDockBlock = sliceCssBlock(styles, '.commandInputDock')
  const inputFormBlock = sliceCssBlock(styles, '.commandInputForm')
  const commandInputBlock = sliceCssBlock(styles, '.commandInput {')

  assert.match(chatPage, /activeProjectRootPath=\{workspace\.activeProjectRootPath\}/u)
  assert.match(source, /activeProjectRootPath:\s*Nullable<string>/u)
  assert.match(source, /type ChatCommandConsoleEntrySource = 'agent' \| 'human'/u)
  assert.match(source, /source:\s*'agent'/u)
  assert.match(source, /source:\s*'human'/u)
  assert.match(source, /RobotIcon/u)
  assert.match(source, /entry\.source === 'agent'/u)
  assert.match(source, /rendererIpc\.workbench\.runWorkbenchCommand/u)
  assert.match(source, /rendererIpc\.workbench\.onWorkbenchRunCommandOutput/u)
  assert.match(source, /handleHumanCommandSubmit/u)
  assert.match(source, /className=\{styles\.commandInputForm\}/u)
  assert.match(source, /className=\{styles\.commandInput\}/u)
  assert.match(source, /className=\{styles\.commandInputSubmit\}/u)

  assert.match(inputDockBlock, /border-top/u)
  assert.match(inputDockBlock, /shrink-0/u)
  assert.doesNotMatch(inputDockBlock, /p-3/u)
  assert.doesNotMatch(inputDockBlock, /padding/u)
  assert.match(inputFormBlock, /display:\s*flex/u)
  assert.doesNotMatch(inputFormBlock, /border-radius/u)
  assert.doesNotMatch(inputFormBlock, /background/u)
  assert.match(commandInputBlock, /min-width:\s*0/u)
  assert.match(commandInputBlock, /flex:\s*1\s+1\s+auto/u)
})
