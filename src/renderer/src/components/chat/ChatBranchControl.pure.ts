export function shouldShowBranchControl(session: {
  checkpoints: { checkpoints: readonly unknown[] }
  branches: readonly unknown[]
  workspaceSourceRoot: unknown
}): boolean {
  const branchingSupported = isPresent(session.workspaceSourceRoot)
  const showBranches = branchingSupported && !session.branches.isEmpty
  return !session.checkpoints.checkpoints.isEmpty || (showBranches && session.branches.length > 1)
}

export function mapBranchTimelineLatestFirst<T, R>(
  items: readonly T[],
  mapItem: (item: T, sourceIndex: number) => R
): R[] {
  const mapped: R[] = []

  for (let sourceIndex = items.length - 1; sourceIndex >= 0; sourceIndex -= 1) {
    if (!(sourceIndex in items)) continue
    mapped.push(mapItem(items[sourceIndex] as T, sourceIndex))
  }

  return mapped
}
