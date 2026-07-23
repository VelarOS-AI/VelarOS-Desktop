import type { WorkbenchShellPort } from '@velaros/workbench/host'

import type {
  SettingsFocusTarget,
  SettingsTab,
} from '@/pages/registry/settingsRouteContract'

export type WorkbenchMainSettingsLocationOpener = (
  tab: SettingsTab,
  focus: SettingsFocusTarget
) => void

export function createWorkbenchMainSettingsLocationOpener(
  appIpc: Pick<WorkbenchShellPort, 'openSettingsWindow'>,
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
