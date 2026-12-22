import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const repositoryRoot = fileURLToPath(new URL('../../../../', import.meta.url))

function readSource(path: string): string {
  return readFileSync(join(repositoryRoot, path), 'utf8').replace(/\r\n/gu, '\n')
}

function listStylesheets(directory: string): string[] {
  return readdirSync(join(repositoryRoot, directory), { recursive: true, encoding: 'utf8' })
    .filter((entry) => entry.endsWith('.css'))
    .map((entry) => join(directory, entry).split(sep).join('/'))
    .sort()
}

/** 样式表里每条带 `:focus-within` 的选择器，前缀所在文件。 */
function focusWithinSelectors(path: string): string[] {
  const source = readSource(path).replace(/\/\*[\s\S]*?\*\//gu, '')
  return [...source.matchAll(/([^{}]+)\{/gu)]
    .flatMap((match) => (match[1] ?? '').split(','))
    .map((selector) => selector.replace(/\s+/gu, ' ').trim())
    .filter((selector) => selector.includes(':focus-within'))
    .map((selector) => `${path} ${selector}`)
}

/**
 * 输入类控件可用 `:focus-within` 画自己的外框，文件夹标题失去悬停时清掉高亮。
 * 悬停操作跟着键盘焦点走：`:focus-visible` 落在行上或行内。鼠标点过的按钮会一直留着焦点，用 `:focus-within` 的话
 * 点完移开它们也不消失。
 */
const AllowedFocusWithin = [
  'src/renderer/src/styles/components/shell/Sidebar.module.css .sessionFolderHeader:focus-within:not(:hover)',
  'src/renderer/src/styles/features/TourOverlay.module.css .inputRow:focus-within',
]

void describe('keyboard focus reveal', () => {
  void test('hover actions do not depend on :focus-within', () => {
    const selectors = listStylesheets('src/renderer').flatMap(focusWithinSelectors).sort()

    assert.deepEqual(selectors, [...AllowedFocusWithin].sort())
  })

  void test('hover actions follow keyboard focus, not a clicked button', () => {
    const sidebar = readSource('src/renderer/src/styles/components/shell/Sidebar.module.css')

    assert.match(
      sidebar,
      /\.sessionItem:hover \.sessionActions,\n\.sessionItem:is\(:focus-visible, :has\(:focus-visible\)\) \.sessionActions \{/u
    )
    assert.match(
      sidebar,
      /\.sessionItem:not\(:hover\):not\(:focus-visible, :has\(:focus-visible\)\)\n\s+\.sessionActionsWithStatus/u
    )
  })
})
