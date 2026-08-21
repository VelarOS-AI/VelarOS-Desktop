import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import { createComputerUseBundledModDefinition } from '../../../../../src/mods/computer-use'
import { createOfficeBundledModDefinition } from '../../../../../src/mods/office'

function assertDeclaredToolsMatchBindings(definition: {
  manifest: { contributes: { tools: readonly { name: string }[] } }
  bindings: { tools: Readonly<Record<string, unknown>> }
}): void {
  assert.deepEqual(
    definition.manifest.contributes.tools.map(({ name }) => name).sort(),
    Object.keys(definition.bindings.tools).sort()
  )
}

void describe('capability Mod registrations', () => {
  void test('registers Computer Use and Office tools exclusively through manifest plus bindings', () => {
    assertDeclaredToolsMatchBindings(createComputerUseBundledModDefinition())
    assertDeclaredToolsMatchBindings(createOfficeBundledModDefinition())

    const hostCollections = readFileSync(
      new URL('../../../../../src/main/tools/ToolCollections.ts', import.meta.url),
      'utf8'
    )
    assert.doesNotMatch(hostCollections, /@velaros-ai\/(?:computer|office)\/tools/u)
    assert.match(hostCollections, /office:\s*\{\}/u)
    assert.match(hostCollections, /'computer-control':\s*\{\}/u)
  })

  void test('keeps Computer Use readiness and Office previews physically inside their Mods', () => {
    const systemStage = readFileSync(
      new URL(
        '../../../../../src/mods/system/renderer/features/chat/ChatSystemWorkspaceStage.tsx',
        import.meta.url
      ),
      'utf8'
    )
    const projectStage = readFileSync(
      new URL(
        '../../../../../src/mods/project/renderer/features/chat/ChatProjectWorkspaceStage.tsx',
        import.meta.url
      ),
      'utf8'
    )

    assert.doesNotMatch(systemStage, /registerDesktopCodeViewerPreviewRenderers|officePreview/u)
    assert.doesNotMatch(projectStage, /registerDesktopCodeViewerPreviewRenderers|officePreview/u)
  })
})
