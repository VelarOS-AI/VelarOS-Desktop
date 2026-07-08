import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'bun:test'

const repoRoot = join(import.meta.dir, '../..')

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

test('workbench starts with the bottom tool window collapsed', () => {
  const source = readRepoFile(
    'src/renderer/src/features/workbench/hooks/useWorkbenchSurfaceState.ts'
  )

  assert.match(
    source,
    /const \[isCommandPanelCollapsed, setIsCommandPanelCollapsed\] = useState\(true\)/u
  )
})
