import { describe, expect, test } from 'bun:test'

import { type PackageSnapshot,planIncrementalBuild } from '../src/buildPlanner'

function snapshot(
  id: string,
  dependencies: readonly string[],
  options: { readonly changed?: boolean; readonly outputPresent?: boolean } = {}
): PackageSnapshot {
  return {
    id,
    dependencies,
    previousInputFingerprint: 'old',
    currentInputFingerprint: options.changed ? 'new' : 'old',
    outputPresent: options.outputPresent ?? true,
  }
}

describe('incremental build invalidation', () => {
  test('rebuilds all transitive dependents in topological order', () => {
    const graph = [
      snapshot('desktop', ['agent', 'ui']),
      snapshot('docs', []),
      snapshot('agent', ['core']),
      snapshot('ui', ['core']),
      snapshot('core', [], { changed: true }),
    ]
    expect(planIncrementalBuild(graph)).toEqual(['core', 'agent', 'ui', 'desktop'])
  })

  test('keeps unrelated branches skipped', () => {
    const graph = [
      snapshot('desktop', ['agent', 'ui']),
      snapshot('agent', ['core']),
      snapshot('ui', [], { changed: true }),
      snapshot('core', []),
      snapshot('docs', []),
    ]
    expect(planIncrementalBuild(graph)).toEqual(['ui', 'desktop'])
  })

  test('treats a missing output as dirty and cascades to consumers', () => {
    const graph = [
      snapshot('desktop', ['agent']),
      snapshot('agent', ['core'], { outputPresent: false }),
      snapshot('core', []),
    ]
    expect(planIncrementalBuild(graph)).toEqual(['agent', 'desktop'])
  })

  test('skips a fully unchanged graph', () => {
    expect(planIncrementalBuild([
      snapshot('core', []),
      snapshot('agent', ['core']),
      snapshot('desktop', ['agent']),
    ])).toEqual([])
  })

  test('fails closed for missing dependencies and cycles', () => {
    expect(() => planIncrementalBuild([snapshot('desktop', ['missing'])])).toThrow(
      'Unknown dependency missing required by desktop'
    )
    expect(() =>
      planIncrementalBuild([
        snapshot('agent', ['core']),
        snapshot('core', ['agent']),
      ])
    ).toThrow('Dependency cycle')
  })
})
