import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

import {
  buildWorkbenchEditorAnimationPlan,
  buildWorkbenchEditorDeleteFrame,
  buildWorkbenchEditorTypeFrame,
} from '../../../src/renderer/src/features/workbench/models/editor/workbenchEditorAutomation'

const ChatInputPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/components/chat/composer/ChatInput.tsx'
)
const WorkbenchChatPanelPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/features/workbench/components/chat/WorkbenchChatPanel.tsx'
)
const WorkbenchPageModelPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/features/workbench/hooks/useStandaloneWorkbenchPageModel.tsx'
)
const WorkbenchPresentationPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/features/workbench/StandaloneWorkbenchPagePresentation.tsx'
)
const WorkbenchAutosavePath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/features/workbench/hooks/useWorkbenchEditorAutosave.ts'
)
const WorkbenchCssPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/features/workbench/WorkbenchPage.module.css'
)

describe('Workbench editor AI control UI', () => {
  test('injects the + menu capability only from the Workbench chat surface', () => {
    const chatInput = readFileSync(ChatInputPath, 'utf8')
    const workbenchPanel = readFileSync(WorkbenchChatPanelPath, 'utf8')

    expect(chatInput).toContain('workbenchEditorControlAvailable = false')
    expect(workbenchPanel).toContain('workbenchEditorControlAvailable: true')
    expect(chatInput).toContain("selectedPromptFeatures.has('workbench-editor')")
  })

  test('waits for editor commands and acknowledges both success and failure', () => {
    const source = readFileSync(WorkbenchPageModelPath, 'utf8')

    expect(source).toContain('onWorkbenchEditorCommand(handleWorkbenchEditorCommand)')
    expect(source).toContain('acknowledgeWorkbenchEditorCommand({')
    expect(source).toContain('success: true')
    expect(source).toContain('success: false')
    expect(source).toContain("case 'move':")
    expect(source).toContain("case 'delete':")
    expect(source).toContain("case 'write':")
    expect(source).toContain("case 'replace':")
  })

  test('plays a focused delete-then-type animation without replaying unchanged text', () => {
    const before = 'export const value = false\nkeep()\n'
    const after = 'export const value = true\nkeep()\n'
    const plan = buildWorkbenchEditorAnimationPlan(before, after)

    expect(plan.prefix).toBe('export const value = ')
    expect(plan.suffix).toBe('e\nkeep()\n')
    expect(buildWorkbenchEditorDeleteFrame(plan, plan.deleteFrameCount)).toBe(
      'export const value = e\nkeep()\n'
    )
    expect(buildWorkbenchEditorTypeFrame(plan, plan.typeFrameCount)).toBe(after)
  })

  test('mounts a blocking automation shield with an explicit exit control', () => {
    const presentation = readFileSync(WorkbenchPresentationPath, 'utf8')
    const pageModel = readFileSync(WorkbenchPageModelPath, 'utf8')
    const autosave = readFileSync(WorkbenchAutosavePath, 'utf8')
    const css = readFileSync(WorkbenchCssPath, 'utf8')
    const shieldBlock = css.match(/\.aiAutomationShield\s*\{[^}]+\}/u)?.[0] ?? ''

    expect(presentation).toContain('<WorkbenchAutomationShield')
    expect(presentation).toContain('data-ai-automation-active={!!automation.state}')
    expect(pageModel).toContain('exitWorkbenchEditorAutomation')
    expect(pageModel).toContain("event.key === 'Escape'")
    expect(autosave).toContain('if (!activeProject || isSavingFile || paused)')
    expect(shieldBlock).toContain('position: absolute;')
    expect(shieldBlock).toContain('z-index: 240;')
    expect(css).toContain('@keyframes workbenchAutomationScan')
  })
})
