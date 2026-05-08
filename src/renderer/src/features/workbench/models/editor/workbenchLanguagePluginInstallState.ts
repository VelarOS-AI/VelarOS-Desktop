const STORAGE_KEY = 'velaros.workbench.languagePlugins.v1'

function readPluginIds(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return []
  }

  return value.filter((item): item is string => typeof item === 'string' && !!item.trim())
}

export function readDownloadedWorkbenchLanguagePluginIds(
  storage: Storage = window.localStorage
): Set<string> {
  try {
    const raw = storage.getItem(STORAGE_KEY)
    if (!raw) {
      return new Set()
    }

    return new Set(readPluginIds(JSON.parse(raw)))
  } catch {
    return new Set()
  }
}

export function saveDownloadedWorkbenchLanguagePluginIds(
  pluginIds: ReadonlySet<string>,
  storage: Storage = window.localStorage
): void {
  storage.setItem(STORAGE_KEY, JSON.stringify([...pluginIds].sort()))
}

export function markWorkbenchLanguagePluginDownloaded(
  pluginId: string,
  storage: Storage = window.localStorage
): Set<string> {
  const next = readDownloadedWorkbenchLanguagePluginIds(storage)
  next.add(pluginId)
  saveDownloadedWorkbenchLanguagePluginIds(next, storage)
  return next
}
