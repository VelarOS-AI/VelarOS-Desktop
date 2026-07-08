import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'bun:test'

const repoRoot = join(import.meta.dir, '../..')

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

test('SettingsPanelDialog opts out of aria-describedby when no description is rendered', () => {
  const source = readRepoFile('packages/ui/src/primitives/overlays/SettingsPanelDialog.tsx')

  assert.match(source, /const hasDescription = !!description/u)
  assert.match(
    source,
    /\{...\(hasDescription \? \{\} : \{ 'aria-describedby': undefined \}\)\}/u,
  )
  assert.match(source, /\{hasDescription && \(/u)
})
