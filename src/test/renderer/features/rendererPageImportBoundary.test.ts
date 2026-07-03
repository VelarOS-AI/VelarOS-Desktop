/**
 * @test-meta
 * title: renderer 页面导入边界
 * summary: 渲染层 · 页面入口优先消费 feature 公开出口，避免把 feature 内部 components/hooks 深路径扩散到路由页。
 * area: renderer
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { test } from 'bun:test'

const TestDir = dirname(fileURLToPath(import.meta.url))
const RendererDir = resolve(TestDir, '../../../renderer/src')

function readRendererFile(relativePath: string): string {
  return readFileSync(resolve(RendererDir, relativePath), 'utf8')
}

test('ChatPage keeps heavy surfaces dynamic and lightweight browser controls static', () => {
  const source = readRendererFile('pages/ChatPage.tsx')

  assert.doesNotMatch(source, /from ['"]@\/features\/chat['"]/u)
  assert.doesNotMatch(source, /from ['"]@\/components\/chat\//u)
  assert.match(source, /from ['"]@\/features\/chat\/surfaces\/ChatBrowserStageSurface['"]/u)
  assert.match(source, /from ['"]@\/features\/chat\/surfaces\/ChatSessionPaneSurface['"]/u)
  assert.match(
    source,
    /from ['"]@components\/chat\/browser\/chrome\/BrowserElementPickerButton['"]/u
  )
  assert.match(
    source,
    /from ['"]@components\/chat\/browser\/chrome\/BrowserSaveRecipeStepButton['"]/u
  )
  assert.doesNotMatch(
    source,
    /import\(['"]@components\/chat\/browser\/chrome\/BrowserElementPickerButton['"]\)/u
  )
  assert.doesNotMatch(
    source,
    /import\(['"]@components\/chat\/browser\/chrome\/BrowserSaveRecipeStepButton['"]\)/u
  )
  assert.match(source, /import\(['"]@\/features\/chat\/surfaces\/ChatDebugPaneSurface['"]\)/u)
})

test('WorkbenchPage consumes workbench feature public exports instead of internals', () => {
  const source = readRendererFile('pages/WorkbenchPage.tsx')

  assert.match(source, /from ['"]@\/features\/workbench['"]/u)
  assert.doesNotMatch(source, /from ['"]@\/features\/workbench\/components\//u)
  assert.doesNotMatch(source, /from ['"]@\/features\/workbench\/hooks\//u)
})

test('SettingsPage delegates tab state and deep-link effects to settings hooks', () => {
  const source = readRendererFile('pages/SettingsPage.tsx')

  assert.match(source, /from ['"]@hooks\/settings\/useSettingsPageModel['"]/u)
  assert.match(source, /getVisibleSettingsTabDefinitions/u)
  assert.match(source, /definition\.render/u)
  assert.doesNotMatch(source, /use(?:Effect|Memo|Ref|State)\b/u)
  assert.doesNotMatch(source, /@utils\/dom\/scroll\.utils/u)
  assert.doesNotMatch(source, /getSettingsFocusElement/u)
})

test('Tasks page is route-eager while its composer stays lazy', () => {
  const pageDefinitions = readRendererFile('pages/registry/pageDefinitions.tsx')
  const tasksPagePresentation = readRendererFile('features/tasks/TasksPagePresentation.tsx')

  assert.match(pageDefinitions, /import TasksPage from ['"]\.\.\/TasksPage['"]/u)
  assert.doesNotMatch(pageDefinitions, /const LazyTasksPage/u)
  assert.doesNotMatch(
    pageDefinitions,
    /id:\s*['"]tasks['"][\s\S]*?<Suspense\s+fallback=\{null\}>[\s\S]*?<LazyTasksPage/u
  )
  assert.match(pageDefinitions, /id:\s*['"]tasks['"][\s\S]*?<TasksPage\s*\/>/u)

  assert.match(tasksPagePresentation, /\blazy\(/u)
  assert.match(
    tasksPagePresentation,
    /import\(['"]\.\/components\/ScheduledTaskComposerDialog['"]\)/u
  )
  assert.match(
    tasksPagePresentation,
    /import\s+type\s+\{\s*ScheduledTaskComposerState\s*\}\s+from\s+['"]\.\/components\/ScheduledTaskComposerDialog['"]/u
  )
  assert.doesNotMatch(
    tasksPagePresentation,
    /import\s+\{\s*ScheduledTaskComposerDialog[\s\S]*?\}\s+from\s+['"]\.\/components\/ScheduledTaskComposerDialog['"]/u
  )
  assert.match(
    tasksPagePresentation,
    /formState\.mode !== 'closed' &&[\s\S]*?<Suspense fallback=\{null\}>[\s\S]*?<LazyScheduledTaskComposerDialog/u
  )
})
