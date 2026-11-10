import { useSyncExternalStore } from 'react'

import {
  type SpaceDescriptor,
  spaceRegistry,
} from '@shared/capabilities/DesktopCapabilityScopeDescriptors'

/** 快捷入口订阅注册表；Feature 增删工作区后无需重建页面。 */
export function useWorkspaceSpaces(): readonly SpaceDescriptor[] {
  useSyncExternalStore(spaceRegistry.subscribe, spaceRegistry.revision, spaceRegistry.revision)
  return spaceRegistry.list().filter((descriptor) => descriptor.showInLauncher)
}
