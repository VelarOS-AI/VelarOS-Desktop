import type { SystemOverview } from '@velaros-ai/system-tools/contracts'

import { rendererIpc } from '@/ipc'

import {
  ensureSessionWorkspaceHydrated,
  type SessionWorkspaceHydrationApi,
} from './hydration'

const rendererSessionWorkspaceHydrationApi: SessionWorkspaceHydrationApi = rendererIpc.workspace

export function ensureSessionWorkspaceHydratedWithIpc(
  sessionId: string
): Promise<SystemOverview> {
  return ensureSessionWorkspaceHydrated(sessionId, rendererSessionWorkspaceHydrationApi)
}
