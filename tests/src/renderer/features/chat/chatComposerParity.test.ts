import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, test } from 'node:test'

function readSource(relativePath: string): string {
  return readFileSync(path.resolve(process.cwd(), relativePath), 'utf8')
}

void describe('Desktop chat composer parity', () => {
  void test('delegates composer presentation to the shared Platform surface policy', () => {
    const sessionSurface = readSource(
      'src/renderer/src/features/chat/surfaces/ChatSessionPaneSurface.tsx'
    )
    const workbench = readSource('src/renderer/src/features/workbench/ExecutionWorkbench.tsx')

    assert.match(sessionSurface, /<ChatSurfaceComposer/)
    assert.match(sessionSurface, /variant=\{variant\}/)
    assert.doesNotMatch(sessionSurface, /<ChatComposer(?:\s|>)/)
    assert.doesNotMatch(workbench, /composerDensity=/)
  })
})
