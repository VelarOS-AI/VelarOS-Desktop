import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const topToolbarSourcePath = resolve(
  import.meta.dir,
  '../../renderer/src/features/workbench/components/chrome/TopToolbar.tsx'
)

function count(source: string, needle: string): number {
  return source.split(needle).length - 1
}

describe('workbench top toolbar code graph action', () => {
  test('uses one graph action for both building and opening the graph', () => {
    const source = readFileSync(topToolbarSourcePath, 'utf8')

    expect(source).not.toContain('BrainIcon')
    expect(count(source, '<WorkbenchTopIconAction')).toBe(2)
    expect(source).toContain(
      "const codeGraphLabel = canOpenCodeGraph\n    ? t('workbench.codeGraphOpenTitle')\n    : t('workbench.aiIndexWarm')"
    )
    expect(source).toContain('function handleCodeGraphAction(): void')
    expect(source).toContain('if (canOpenCodeGraph) {')
    expect(source).toContain('onOpenCodeGraph()')
    expect(source).toContain('onStartProjectAiIndex()')
    expect(source).toContain('onClick={handleCodeGraphAction}')
    expect(source).toContain('disabled={aiIndexRunning}')
    expect(source).not.toContain('disabled={!canOpenCodeGraph}')
  })
})
