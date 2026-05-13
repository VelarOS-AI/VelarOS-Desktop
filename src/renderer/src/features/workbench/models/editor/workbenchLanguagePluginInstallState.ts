export const WORKBENCH_LANGUAGE_PLUGIN_STORAGE_KEY = 'velaros.workbench.languagePlugins.v1'
export const WORKBENCH_LANGUAGE_PLUGIN_INSTALL_STATE_CHANGED_EVENT =
  'velaros:workbench-language-plugins-changed'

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
    const raw = storage.getItem(WORKBENCH_LANGUAGE_PLUGIN_STORAGE_KEY)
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
  storage.setItem(WORKBENCH_LANGUAGE_PLUGIN_STORAGE_KEY, JSON.stringify([...pluginIds].sort()))
  emitWorkbenchLanguagePluginInstallStateChanged(pluginIds)
}

export function emitWorkbenchLanguagePluginInstallStateChanged(
  pluginIds: ReadonlySet<string>,
  target: Window | null = typeof window === 'undefined' ? null : window
): void {
  target?.dispatchEvent(
    new CustomEvent(WORKBENCH_LANGUAGE_PLUGIN_INSTALL_STATE_CHANGED_EVENT, {
      detail: { pluginIds: [...pluginIds].sort() },
    })
  )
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
