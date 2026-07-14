export interface GroupedDebugEntry<T> {
  key: string
  items: T[]
  latest: T
  count: number
}

export function groupDebugEntriesByKey<T>(
  entries: T[],
  buildKey: (entry: T) => string
): Array<GroupedDebugEntry<T>> {
  const groups = new Map<string, T[]>()

  entries.forEach((entry) => {
    const key = buildKey(entry)
    const bucket = groups.get(key)
    if (bucket) {
      bucket.push(entry)
      return
    }
    groups.set(key, [entry])
  })

  return [...groups.entries()].map(([key, items]) => ({
    key,
    items,
    latest: items[items.length - 1]!,
    count: items.length,
  }))
}
