import type { RendererIpcApi } from '@velaros/ipc'

import type {
  SettingsFocusTarget,
  SettingsTab,
} from '@/pages/registry/settingsRouteContract'

export type WorkbenchMainSettingsLocationOpener = (
  tab: SettingsTab,
  focus: SettingsFocusTarget
) => void

export function createWorkbenchMainSettingsLocationOpener(
  appIpc: Pick<RendererIpcApi['app'], 'openSettingsWindow'>,
  createRequestKey: () => number = Date.now
): WorkbenchMainSettingsLocationOpener {
  return (tab, focus) => {
    void appIpc.openSettingsWindow({
      tab,
      focus,
      request: createRequestKey(),
    })
  }
}
