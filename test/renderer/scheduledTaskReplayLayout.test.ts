import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, test } from 'bun:test'

const repoRoot = join(import.meta.dir, '../..')

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

function extractCssRule(source: string, selector: string): string {
  const selectorIndex = source.indexOf(selector)
  expect(selectorIndex).toBeGreaterThanOrEqual(0)

  const openBraceIndex = source.indexOf('{', selectorIndex)
  expect(openBraceIndex).toBeGreaterThanOrEqual(0)

  const closeBraceIndex = source.indexOf('}', openBraceIndex)
  expect(closeBraceIndex).toBeGreaterThanOrEqual(0)

  return source.slice(openBraceIndex + 1, closeBraceIndex)
}

function extractBetween(source: string, start: string, end: string): string {
  const startIndex = source.indexOf(start)
  expect(startIndex).toBeGreaterThanOrEqual(0)

  const endIndex = source.indexOf(end, startIndex)
  expect(endIndex).toBeGreaterThanOrEqual(0)

  return source.slice(startIndex, endIndex)
}

test('scheduled task replay user rows stay content-sized inside worker thread chat', () => {
  const css = readRepoFile('src/renderer/src/styles/components/chat/ChatWindow.module.css')
  const userRootRule = extractCssRule(
    css,
    ".workerThreadNestedChat :global([data-message-role='user'])"
  )
  const userRowRule = extractCssRule(
    css,
    ".workerThreadNestedChat :global([data-message-role='user'] > div)"
  )

  expect(userRootRule).not.toContain('justify-content: flex-start;')
  expect(userRowRule).toMatch(/^\s*width:\s*fit-content;/m)
  expect(userRowRule).toContain('max-width: 100%;')
  expect(userRowRule).not.toMatch(/^\s*width:\s*100%;/m)
})

test('scheduled task replay title sits in the top action row with the run time', () => {
  const source = readRepoFile('src/renderer/src/features/tasks/TasksPagePresentation.tsx')
  const replayPanel = extractBetween(
    source,
    'function ScheduledTaskRunReplayPanel',
    'interface TaskDetailRowProps'
  )

  expect(replayPanel).toContain(
    "const replayTitle = `${formatTimestamp(thread.startedAt)} ${t('tasksPage.runReplayTitle')}`"
  )
  expect(replayPanel).toContain("className={cx('taskReplayHeader')}")
  expect(replayPanel).toContain("className={cx('taskReplayHeaderRight')}")
  expect(replayPanel).toContain("className={cx('taskReplayTitle')}")
  expect(replayPanel).toContain('title={replayTitle}')
  expect(replayPanel).not.toContain("className={cx('taskDetailHeader')}")
})

test('scheduled task replay body fills the available panel height', () => {
  const taskSource = readRepoFile('src/renderer/src/features/tasks/TasksPagePresentation.tsx')
  const workerThreadSource = readRepoFile(
    'src/renderer/src/components/chat/conversation/worker-threads/WorkerThreadThreadBody.tsx'
  )
  const chatCss = readRepoFile('src/renderer/src/styles/components/chat/ChatWindow.module.css')
  const replayPanel = extractBetween(
    taskSource,
    'function ScheduledTaskRunReplayPanel',
    'interface TaskDetailRowProps'
  )
  const fillRule = extractCssRule(chatCss, '.workerThreadNestedChatFillHeight')
  const transcriptFillRule = extractCssRule(chatCss, '.workerThreadNestedChatTranscriptFillHeight')

  expect(replayPanel).toContain('fillHeight')
  expect(workerThreadSource).toContain('fillHeight?: boolean')
  expect(workerThreadSource).toContain("fillHeight && 'workerThreadNestedChatFillHeight'")
  expect(workerThreadSource).toContain(
    "className={cx(fillHeight && 'workerThreadNestedChatTranscriptFillHeight')}"
  )
  expect(fillRule).toContain('@apply flex-1;')
  expect(fillRule).toContain('max-height: none;')
  expect(transcriptFillRule).toContain('@apply min-h-0 flex-1;')
})
