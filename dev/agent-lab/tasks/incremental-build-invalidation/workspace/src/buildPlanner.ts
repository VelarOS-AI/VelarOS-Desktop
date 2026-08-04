export interface PackageSnapshot {
  readonly id: string
  readonly dependencies: readonly string[]
  readonly previousInputFingerprint: string
  readonly currentInputFingerprint: string
  readonly outputPresent: boolean
}

function topologicalOrder(packages: readonly PackageSnapshot[]): readonly PackageSnapshot[] {
  const byId = new Map(packages.map((item) => [item.id, item]))
  const state = new Map<string, 'visiting' | 'visited'>()
  const ordered: PackageSnapshot[] = []

  const visit = (item: PackageSnapshot): void => {
    const currentState = state.get(item.id)
    if (currentState === 'visited') return
    if (currentState === 'visiting') throw new Error(`Dependency cycle includes ${item.id}`)
    state.set(item.id, 'visiting')
    for (const dependencyId of item.dependencies) {
      const dependency = byId.get(dependencyId)
      if (!dependency) throw new Error(`Unknown dependency ${dependencyId} required by ${item.id}`)
      visit(dependency)
    }
    state.set(item.id, 'visited')
    ordered.push(item)
  }

  for (const item of packages) visit(item)
  return ordered
}

export function planIncrementalBuild(packages: readonly PackageSnapshot[]): readonly string[] {
  return topologicalOrder(packages)
    .filter(
      (item) =>
        item.previousInputFingerprint !== item.currentInputFingerprint || !item.outputPresent
    )
    .map((item) => item.id)
}
