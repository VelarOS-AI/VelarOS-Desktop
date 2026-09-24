import type {
  BrowserSaveRecipeStepRequest,
  BrowserSaveRecipeStepResult,
} from '@velaros-ai/browser/core'
import type {
  BrowserPageNavigationResult,
  BrowserPageWindowState,
  BrowserRecipeDryRunSummary,
  BrowserRecipeSkeletonPreview,
  BrowserScreenshotArtifact,
  BrowserUserScriptMutationResult,
  BrowserViewportResult,
  BrowserWorkspaceArtifactsOverview,
} from '@velaros-ai/browser/core'
import type { ProjectReadFileResult } from '@velaros-ai/project'
import type { DesktopSpaceOverview } from '@velaros/ipc'
import type {
  DesktopBrowserPageLaunchRequest,
  DesktopBrowserPageNavigationRequest,
  DesktopBrowserPagePresentationRequest,
  DesktopBrowserPageRuntimeRequest,
  DesktopBrowserRecipeSkeletonPreviewRequest,
  DesktopBrowserScreenshotRequest,
  DesktopBrowserSiteRequest,
  DesktopBrowserUserScriptsRequest,
  DesktopBrowserViewportRequest,
  DesktopBrowserWorkspaceArtifactsRequest,
  DesktopBrowserWorkspaceFileRequest,
  DesktopSessionRequest,
} from '@velaros/ipc'
import { IpcChannel } from '@velaros/ipc'
import { IpcEndpoint } from '@main/platform/adapters/ipc'
import {
  normalizeDesktopBrowserScreenshotRequest,
  withResolvedDesktopSession,
} from '@main/platform/adapters/windows/native'
import type { DesktopBrowserService } from './DesktopBrowserService'

export class BrowserIpc extends IpcEndpoint {
  constructor(private readonly service: DesktopBrowserService) {
    super()
  }
  protected registerHandlers(): void {
    this.handleResult(
      IpcChannel.Browser_GetWorkspaceArtifacts,
      async (
        event,
        request?: DesktopBrowserWorkspaceArtifactsRequest
      ): Promise<BrowserWorkspaceArtifactsOverview> => {
        const normalized = withResolvedDesktopSession<DesktopBrowserWorkspaceArtifactsRequest>(
          event,
          request
        )
        return this.service.getBrowserWorkspaceArtifacts(
          normalized.sessionId,
          normalized.kind,
          normalized.limit
        )
      }
    )
    this.handleResult(
      IpcChannel.Browser_ManageUserScripts,
      (
        event,
        request: DesktopBrowserUserScriptsRequest
      ): Promise<BrowserUserScriptMutationResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.service.manageUserScripts(normalized.sessionId, normalized.request)
      }
    )
    this.handleResult(
      IpcChannel.Browser_ReadWorkspaceFile,
      (event, request: DesktopBrowserWorkspaceFileRequest): Promise<ProjectReadFileResult> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.service.readBrowserWorkspaceFile(
          normalized.sessionId,
          normalized.path,
          normalized.maxChars
        )
      }
    )
    this.handleResult(
      IpcChannel.Browser_GetRecipeSkeletonPreview,
      (
        event,
        request: DesktopBrowserRecipeSkeletonPreviewRequest
      ): Promise<BrowserRecipeSkeletonPreview> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.service.getBrowserRecipeSkeletonPreview(normalized.sessionId, normalized.path)
      }
    )
    this.handleResult(
      IpcChannel.Browser_DryRunRecipe,
      (
        event,
        request: DesktopBrowserRecipeSkeletonPreviewRequest
      ): Promise<BrowserRecipeDryRunSummary> => {
        const normalized = withResolvedDesktopSession(event, request)
        return this.service.dryRunRecipe(normalized.sessionId, normalized.path)
      }
    )
    this.handleResult(
      IpcChannel.Browser_SaveRecipeStepFromSelection,
      (event, request: BrowserSaveRecipeStepRequest): Promise<BrowserSaveRecipeStepResult> =>
        this.service.saveRecipeStepFromSelection(withResolvedDesktopSession(event, request))
    )
    this.handleResult(
      IpcChannel.Browser_AttachPage,
      (event, request: DesktopBrowserPagePresentationRequest): Promise<BrowserPageWindowState> =>
        this.service.attachBrowserPage(withResolvedDesktopSession(event, request))
    )
    this.handleResult(
      IpcChannel.Browser_LaunchExternalPage,
      (event, request?: DesktopBrowserPageLaunchRequest): Promise<BrowserPageWindowState> =>
        this.service.launchExternalBrowserPage(withResolvedDesktopSession(event, request))
    )
    this.handleResult(
      IpcChannel.Browser_DetachPage,
      (event, request?: DesktopBrowserPageRuntimeRequest): Promise<BrowserPageWindowState> =>
        this.service.detachBrowserPage(withResolvedDesktopSession(event, request))
    )
    this.handleResult(
      IpcChannel.Browser_NavigatePage,
      (event, request: DesktopBrowserPageNavigationRequest): Promise<BrowserPageNavigationResult> =>
        this.service.navigateBrowserPage(withResolvedDesktopSession(event, request))
    )
    this.handleResult(
      IpcChannel.Browser_SetViewport,
      (event, request: DesktopBrowserViewportRequest): Promise<BrowserViewportResult> =>
        this.service.setBrowserViewport(withResolvedDesktopSession(event, request))
    )
    this.handleResult(
      IpcChannel.Browser_EnterSite,
      (event, request: DesktopBrowserSiteRequest): DesktopSpaceOverview =>
        this.service.enterBrowserSite(withResolvedDesktopSession(event, request))
    )
    this.handleResult(
      IpcChannel.Browser_CapturePageScreenshot,
      (event, request?: DesktopBrowserScreenshotRequest): Promise<BrowserScreenshotArtifact> =>
        this.service.captureBrowserPageScreenshot(
          normalizeDesktopBrowserScreenshotRequest(event, request)
        )
    )
    this.handleResult(
      IpcChannel.Browser_LeaveSite,
      (event, request?: DesktopSessionRequest): Promise<DesktopSpaceOverview> =>
        this.service.leaveBrowserSite(withResolvedDesktopSession(event, request).sessionId)
    )
  }
}
