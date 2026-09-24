import { useCallback } from 'react'
import type {
  ControlledBrowserSurface,
  ControlledBrowserSurfaceRenderOptions,
} from '@velaros-ai/velaros/browser'
import type { ControlledBrowserSurfaceInput } from '@velaros-ai/velaros/browser/contracts'
import { toNullable } from '@velaros-ai/core'

import { useAgentSurfaceWorkspaceBrowser } from '@/features/agentSurface/hooks/useAgentSurfaceWorkspaceBrowser'

import { DesktopControlledBrowserSurfaceView } from './DesktopControlledBrowserSurfaceView'

export function useDesktopControlledBrowserSurface({
  sessionId,
  workspaceRefreshKey,
  activationToken,
}: ControlledBrowserSurfaceInput): ControlledBrowserSurface {
  const workspace = useAgentSurfaceWorkspaceBrowser({
    sessionId,
    workspaceRefreshKey,
  })
  const browserSurface = workspace.browserSurface
  const render = useCallback(
    ({ onElementPicked, onRequestClose }: ControlledBrowserSurfaceRenderOptions) => (
      <DesktopControlledBrowserSurfaceView
        browserSurface={browserSurface}
        sessionId={sessionId}
        onElementPicked={onElementPicked}
        onRequestClose={onRequestClose}
      />
    ),
    [browserSurface, sessionId]
  )

  return {
    sessionId,
    active: !!browserSurface.browserContext,
    activationToken,
    page: {
      url: toNullable(browserSurface.stage.addressUrl ?? browserSurface.browserContext?.url),
      title: browserSurface.stage.addressLabel,
    },
    render,
  }
}
