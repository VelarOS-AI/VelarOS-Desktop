import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

const repositoryRoot = fileURLToPath(new URL('../../../../../', import.meta.url))

function readSource(path: string): string {
  return readFileSync(join(repositoryRoot, path), 'utf8')
}

function listStylesheets(directory: string): string[] {
  return readdirSync(join(repositoryRoot, directory), { recursive: true, encoding: 'utf8' })
    .filter((entry) => entry.endsWith('.css'))
    .map((entry) => join(directory, entry))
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
 * `:focus-within` 只留给两类地方：输入类控件打字时画自己的外框（搜索框、地址栏、表单行），以及键盘切换
 * 会话模式里「键盘光标」所在的那一行（点过的文件夹标题也刻意不留高亮）。悬停才出现的操作按钮与悬停高亮
 * 跟着键盘焦点走：`:focus-visible` 落在行上或行内。鼠标点过的按钮会一直留着焦点，用 `:focus-within` 的话
 * 点完移开它们也不消失。
 */
const AllowedFocusWithin = [
  'src/mods/browser/renderer/styles/components/chat/browser/workspace/BrowserWorkspaceStage.module.css .addressForm:focus-within',
  'src/mods/browser/renderer/styles/components/chat/browser/workspace/BrowserWorkspaceStage.module.css .addressForm:focus-within .addressInput',
  'src/mods/browser/renderer/styles/components/chat/browser/workspace/BrowserWorkspaceStage.module.css .startSearchBox:focus-within',
  'src/mods/project/renderer/styles/ProjectGitControl.module.css .gitBranchSearchField:focus-within',
  'src/mods/scheduled-tasks/renderer/styles/TasksPage.module.css .scheduledTaskToolbarUrlField:focus-within',
  'src/renderer/src/pages/ArchivePage.module.css .searchField:focus-within',
  'src/renderer/src/styles/components/shell/Sidebar.module.css .sessionListKeyboardActive .sessionItem:focus-within',
  'src/renderer/src/styles/components/shell/Sidebar.module.css .sessionListKeyboardActive .sessionFolderHeader:focus-within',
  'src/renderer/src/styles/components/shell/Sidebar.module.css .sessionListKeyboardActive .sessionFolderHeader:focus-within:not(:hover)',
  'src/renderer/src/styles/components/shell/Sidebar.module.css .sessionFolderHeader:focus-within:not(:hover)',
  'src/renderer/src/styles/components/shell/Sidebar.module.css .sessionListKeyboardActive .sessionFolderHeader:focus-within .sessionFolderControls',
  'src/renderer/src/styles/components/shell/Sidebar.module.css .sessionListKeyboardActive .sessionFolderHeader:focus-within .folderAddControl',
  'src/renderer/src/styles/features/onboarding/TourOverlay.module.css .inputRow:focus-within',
]

void describe('keyboard focus reveal', () => {
  void test('only input controls and the keyboard session cursor react to :focus-within', () => {
    const selectors = ['src/renderer', 'src/mods', 'src/plugins']
      .flatMap(listStylesheets)
      .flatMap(focusWithinSelectors)
      .sort()

    assert.deepEqual(selectors, [...AllowedFocusWithin].sort())
  })

  void test('hover actions follow keyboard focus, not a clicked button', () => {
    const sidebar = readSource('src/renderer/src/styles/components/shell/Sidebar.module.css')
    const archive = readSource('src/renderer/src/pages/ArchivePage.module.css')

    assert.match(
      sidebar,
      /\.sessionItem:hover \.sessionActions,\n\.sessionItem:is\(:focus-visible, :has\(:focus-visible\)\) \.sessionActions \{/u
    )
    assert.match(
      sidebar,
      /\.sessionItem:not\(:hover\):not\(:focus-visible, :has\(:focus-visible\)\)\n\s+\.sessionActionsWithStatus/u
    )
    assert.match(
      archive,
      /\.sessionRow:hover \.sessionActions,\n\.sessionRow:is\(:focus-visible, :has\(:focus-visible\)\) \.sessionActions,/u
    )
  })
})
