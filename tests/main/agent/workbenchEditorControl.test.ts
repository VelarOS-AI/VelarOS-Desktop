import '../../setup/bunExtensions'

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

import { getPromptFeatureManifest } from '@velaros/core/constants/promptFeatures'

import { resolveToolResultMeta } from '../../../packages/agent-runtime/src/tools/result-effects'
import { isWorkbenchEditorControlAvailable } from '../../../src/main/agent/WorkbenchEditorControlPolicy'

const WorkbenchToolsPath = resolve(
  import.meta.dir,
  '../../../src/main/tools/collections/builtin/WorkbenchWorkspace.tool.ts'
)

function createAvailabilityContext(input: {
  surface: 'chat' | 'workbench-ai'
  enabled: boolean
}) {
  return {
    agentSurfaceId: input.surface,
    codingSession: {
      hasPromptFeatureAccess: (feature: string) =>
        feature === 'workbench-editor' && input.enabled,
    },
  } as any
}

describe('Workbench editor AI control', () => {
  test('registers an explicit prompt feature without opening unrelated tool categories', () => {
    const manifest = getPromptFeatureManifest('workbench-editor')

    expect(manifest?.labelKey).toBe('chat.composerWorkbenchEditorControl')
    expect(manifest?.toolCategoryIds).toEqual([])
  })

  test('exposes editor commands only on Workbench after the user enables the feature', () => {
    expect(isWorkbenchEditorControlAvailable(createAvailabilityContext({ surface: 'workbench-ai', enabled: false }))).toBe(false)
    expect(isWorkbenchEditorControlAvailable(createAvailabilityContext({ surface: 'chat', enabled: true }))).toBe(false)
    expect(isWorkbenchEditorControlAvailable(createAvailabilityContext({ surface: 'workbench-ai', enabled: true }))).toBe(true)
  })

  test('keeps navigation read-only and gates file mutations behind write permission', () => {
    const source = readFileSync(WorkbenchToolsPath, 'utf8')
    const navigationBlock = source.slice(
      source.indexOf("name: 'workbench_editor'"),
      source.indexOf("name: 'workbench_editor_files'")
    )
    const mutationBlock = source.slice(source.indexOf("name: 'workbench_editor_files'"))

    expect(navigationBlock).toContain("permissions: ['fs:read']")
    expect(mutationBlock).toContain("permissions: ['fs:read', 'fs:write']")
    expect(source).toContain("action: z.literal('write')")
    expect(source).toContain("action: z.literal('replace')")
  })

  test('marks synchronized file commands as workspace mutations for chat refresh', () => {
    expect(
      resolveToolResultMeta('workbench_editor_files', {
        changed: true,
        changedFiles: ['src/old.ts', 'src/new.ts'],
      }).effects
    ).toEqual({ workspaceRefresh: true, fileChanged: true })
  })
})
