import type { DesktopSpaceOverview } from '@velaros/ipc'

import { rendererIpc } from '@/ipc'

import { type DesktopSpaceHydrationApi, ensureSessionWorkspaceHydrated } from './hydration'

const rendererSessionWorkspaceHydrationApi: DesktopSpaceHydrationApi = rendererIpc

export function ensureSessionWorkspaceHydratedWithIpc(
  sessionId: string
): Promise<DesktopSpaceOverview> {
  return ensureSessionWorkspaceHydrated(sessionId, rendererSessionWorkspaceHydrationApi)
}
