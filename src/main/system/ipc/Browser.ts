import { IpcChannel } from '@shared/constants/ipc'
import type {
  BrowserPageNavigationResult,
  BrowserPageWindowState,
  BrowserRecipeSkeletonPreview,
  BrowserScreenshotArtifact,
  BrowserWorkspaceArtifactsOverview,
  SystemBrowserPageNavigationRequest,
  SystemBrowserPagePresentationRequest,
  SystemBrowserRecipeSkeletonPreviewRequest,
  SystemBrowserScreenshotRequest,
  SystemBrowserSiteRequest,
  SystemBrowserWorkspaceArtifactsRequest,
  SystemOverview,
  SystemSessionRequest,
} from '@shared/types'
import type { SystemService } from '../service/SystemService'
import type { RegisterIpcResult } from '../../ipc/Registrar'
import {
  normalizeSystemBrowserScreenshotRequest,
  normalizeSystemSessionRequest,
  resolveSystemIpcSessionId,
} from './Normalizer'

function registerBrowserIpc(register: RegisterIpcResult, systemService: SystemService): void {
  register(
    IpcChannel.System_GetBrowserWorkspaceArtifacts,
    async (
      event,
      request?: SystemBrowserWorkspaceArtifactsRequest,
    ): Promise<BrowserWorkspaceArtifactsOverview> => {
      const sessionId = resolveSystemIpcSessionId(event, request?.sessionId)
      return systemService.getBrowserWorkspaceArtifacts(sessionId, request?.kind, request?.limit)
    },
  )

  register(
    IpcChannel.System_GetBrowserRecipeSkeletonPreview,
    (
      event,
      request: SystemBrowserRecipeSkeletonPreviewRequest,
    ): Promise<BrowserRecipeSkeletonPreview> =>
      systemService.getBrowserRecipeSkeletonPreview(
        resolveSystemIpcSessionId(event, request.sessionId),
        request.path,
      ),
  )

  register(
    IpcChannel.System_AttachBrowserPage,
    (event, request: SystemBrowserPagePresentationRequest): Promise<BrowserPageWindowState> =>
      systemService.attachBrowserPage({
        ...request,
        sessionId: resolveSystemIpcSessionId(event, request.sessionId),
      }),
  )

  register(
    IpcChannel.System_DetachBrowserPage,
    (event, request?: SystemSessionRequest): Promise<BrowserPageWindowState> =>
      systemService.detachBrowserPage(normalizeSystemSessionRequest(event, request).sessionId),
  )

  register(
    IpcChannel.System_NavigateBrowserPage,
    (event, request: SystemBrowserPageNavigationRequest): Promise<BrowserPageNavigationResult> =>
      systemService.navigateBrowserPage({
        ...request,
        sessionId: resolveSystemIpcSessionId(event, request.sessionId),
      }),
  )

  register(
    IpcChannel.System_EnterBrowserSite,
    (event, request: SystemBrowserSiteRequest): SystemOverview =>
      systemService.enterBrowserSite({
        ...request,
        sessionId: resolveSystemIpcSessionId(event, request.sessionId),
      }),
  )

  register(
    IpcChannel.System_CaptureBrowserPageScreenshot,
    (event, request?: SystemBrowserScreenshotRequest): Promise<BrowserScreenshotArtifact> =>
      systemService.captureBrowserPageScreenshot(
        normalizeSystemBrowserScreenshotRequest(event, request),
      ),
  )

  register(
    IpcChannel.System_LeaveBrowserSite,
    (event, request?: SystemSessionRequest): Promise<SystemOverview> =>
      systemService.leaveBrowserSite(normalizeSystemSessionRequest(event, request).sessionId),
  )
}

export { registerBrowserIpc }
