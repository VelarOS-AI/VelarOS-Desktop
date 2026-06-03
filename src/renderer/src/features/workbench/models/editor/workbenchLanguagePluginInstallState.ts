import { createLocalStorageJsonStore, type StorageLike } from '@utils/storage'

export const WORKBENCH_LANGUAGE_PLUGIN_STORAGE_KEY = 'velaros.workbench.languagePlugins.v1'
export const WORKBENCH_LANGUAGE_PLUGIN_INSTALL_STATE_CHANGED_EVENT =
  'velaros:workbench-language-plugins-changed'
const log = Log.tag('workbench-language-plugin-install-state')

function readPluginIds(value: any): string[] {
  if (!isArray(value)) {
    return []
  }

  return value.filter((item): item is string => isNonBlankString(item))
}

const downloadedLanguagePluginIdsStore = createLocalStorageJsonStore<string[]>({
  key: WORKBENCH_LANGUAGE_PLUGIN_STORAGE_KEY,
  fallback: () => [],
  normalize: readPluginIds,
  log,
  readErrorMessage: '读取已下载语言插件状态失败，使用空集合',
  writeErrorMessage: '写入已下载语言插件状态失败',
})

export function readDownloadedWorkbenchLanguagePluginIds(storage?: StorageLike): Set<string> {
  return new Set(downloadedLanguagePluginIdsStore.read(storage))
}

export function saveDownloadedWorkbenchLanguagePluginIds(
  pluginIds: ReadonlySet<string>,
  storage?: StorageLike
): void {
  downloadedLanguagePluginIdsStore.write([...pluginIds].sort(), storage)
  emitWorkbenchLanguagePluginInstallStateChanged(pluginIds)
}

export function emitWorkbenchLanguagePluginInstallStateChanged(
  pluginIds: ReadonlySet<string>,
  target: Window = window
): void {
  target.dispatchEvent(
    new CustomEvent(WORKBENCH_LANGUAGE_PLUGIN_INSTALL_STATE_CHANGED_EVENT, {
      detail: { pluginIds: [...pluginIds].sort() },
    })
  )
}

export function markWorkbenchLanguagePluginDownloaded(
  pluginId: string,
  storage?: StorageLike
): Set<string> {
  const next = readDownloadedWorkbenchLanguagePluginIds(storage)
  next.add(pluginId)
  saveDownloadedWorkbenchLanguagePluginIds(next, storage)
  return next
}
