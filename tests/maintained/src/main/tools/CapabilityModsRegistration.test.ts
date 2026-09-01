import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describe, test } from 'node:test'

import { createOfficeBundledModDefinition } from '../../../../../src/mods/office'
import { ComputerUsePluginToolProvider } from '../../../../../src/plugins/computeruse/main/ComputerUsePluginToolProvider'
import { ComputerUseTools } from '../../../../../src/plugins/computeruse/main/tools/ComputerUse.tool'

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
  void test('registers Computer Use through its plugin provider and Office through its Mod', () => {
    assert.deepEqual(
      new ComputerUsePluginToolProvider()
        .listTools()
        .map(({ name }) => name)
        .sort(),
      Object.keys(ComputerUseTools).sort()
    )
    assertDeclaredToolsMatchBindings(createOfficeBundledModDefinition())

    const hostCollections = readFileSync(
      new URL('../../../../../src/main/tools/ToolCollections.ts', import.meta.url),
      'utf8'
    )
    assert.match(hostCollections, /@plugins\/computeruse\/main\/tools\/ComputerUse\.tool/u)
    assert.doesNotMatch(hostCollections, /@velaros-ai\/(?:computer|office)\/tools/u)
    assert.match(hostCollections, /office:\s*\{\}/u)
    assert.match(hostCollections, /'computer-control':\s*\{\}/u)
  })

  void test('keeps plugin readiness and Office previews inside their owning extension directories', () => {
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
