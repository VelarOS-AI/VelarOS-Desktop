/** Browser fixture for the catalog list and change ports used by a real renderer window. */
export function createFeatureCatalog(entries = [], profile = 'lite') {
  let features = entries.map((item) => typeof item === 'string' ? { id: item, installed: true, enabled: true } : item)
  const listeners = new Set()
  return {
    listFeatures: async () => ({ ok: true, data: { profile, features: structuredClone(features) } }),
    onFeaturesChanged(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    publish(next, change) {
      features = next
      for (const listener of listeners) listener(change)
    },
  }
}
