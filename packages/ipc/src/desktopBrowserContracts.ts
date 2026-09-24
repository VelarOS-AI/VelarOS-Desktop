/** Desktop Browser 空间 IPC contracts. */

import type {
  BrowserCaptureScreenshotOptions,
  BrowserElementSelection,
  BrowserElementSelectionStep,
  BrowserNavigationHistoryRestore,
  BrowserPageNavigationOptions,
  BrowserSiteContext,
  BrowserUserScriptManageRequest,
  BrowserViewportOptions,
} from '@velaros-ai/velaros/browser/contracts'

import type { DesktopSessionRequest, DesktopSpaceOverview } from './desktopSpaceContracts'

/**
 * 浏览器配方与站点工作区产物的数据形状，原先借用旧 `@velaros-ai/browser` 包的契约；当前 Platform
 * 的浏览器能力没有这两块。对应的主进程实现已随旧包断开（通道见
 * `scripts/checks/ipcDisconnectedChannels.json`）。
 */

export interface BrowserRecipeDryRunSummary {
  path: string
  url: string
  title: Nullable<string>
  executableStepCount: number
  readyStepCount: number
  missingInputCount: number
  skippedStepCount: number
  requiredInputNames: string[]
  /** 缺失的输入项（step 里声明了、这次没给值的字段）。 */
  missingInputs: BrowserRecipeDryRunMissingInput[]
  steps: BrowserRecipeDryRunStep[]
}

export interface BrowserRecipeDryRunMissingInput {
  stepId: string
  name: string
  label: string
  required: boolean
}

export interface BrowserRecipeDryRunStep {
  id: string
  kind: string
  status: string
  message: string
  inputName: Nullable<string>
  targetCss: Nullable<string>
}

export interface BrowserRecipeSkeletonPreview {
  path: string
  url: string
  title: string
  summary: string
  inputs: BrowserRecipeSkeletonStepInput[]
  stepCount: number
  requiredInputNames: string[]
  optionalInputNames: string[]
  generatedAt: number
}

export interface BrowserRecipeSkeletonStepInput {
  name: string
  label: string
  type: string
  required: boolean
}

export type BrowserRecipeSkeletonStepKind =
  | 'review_page'
  | 'review_section'
  | 'click_action'
  | 'fill_field'
  | 'follow_link'
  | 'extract_links'
  | 'wait_for_selector'
  | 'scroll'
  | 'navigate'
  | 'extract_table'
  | 'extract_list'

export interface BrowserSaveRecipeStepRequest {
  sessionId: string
  selection: BrowserElementSelection
  stepKind?: BrowserRecipeSkeletonStepKind
  recipePath?: string
}

export interface BrowserSaveRecipeStepResult {
  recipePath: string
  stepId: string
  stepCount: number
}

export type BrowserWorkspaceArtifactKind =
  'page' | 'recipe' | 'extract' | 'note' | 'run' | 'download'

export interface BrowserWorkspaceArtifactListItem {
  kind: BrowserWorkspaceArtifactKind
  type: 'file' | 'directory'
  path: string
  relativePath: string
  name: string
}

export interface BrowserWorkspaceArtifactsOverview {
  browserContext: BrowserSiteContext
  manifest: BrowserWorkspaceManifest
  artifacts: BrowserWorkspaceArtifactListItem[]
}

export interface BrowserWorkspaceManifest {
  version: 1
  siteUrl: string
  siteOrigin: Nullable<string>
  workspaceRoot: string
  directories: Record<BrowserWorkspaceArtifactKind, string>
  createdAt: number
  lastActivatedAt: number
}

export interface DesktopBrowserSiteChangedEvent {
  sessionId: string
  overview: DesktopSpaceOverview
  navigationHistory?: LooseOptional<BrowserNavigationHistoryRestore>
}

/** 模型或主进程修改受控页面 viewport 后推送给可见浏览器工作区。 */
export interface DesktopBrowserViewportChangedEvent {
  sessionId: string
  viewport: BrowserViewportOptions
  changedAt: number
}

export interface DesktopBrowserPageRuntimeRequest extends DesktopSessionRequest {
  browserScopeId?: LooseOptional<string>
}

export interface DesktopBrowserWorkspaceArtifactsRequest extends DesktopSessionRequest {
  kind?: BrowserWorkspaceArtifactKind
  limit?: number
}

export interface DesktopBrowserUserScriptsRequest extends DesktopSessionRequest {
  request: BrowserUserScriptManageRequest
}

export interface DesktopBrowserWorkspaceFileRequest extends DesktopSessionRequest {
  /** 当前站点工作区内的相对路径，或由 browser:files 返回的绝对路径。 */
  path: string
  /** Renderer 预览的字符上限；Host 仍会施加硬上限。 */
  maxChars?: number
}

export interface DesktopBrowserRecipeSkeletonPreviewRequest extends DesktopSessionRequest {
  path: string
}

export interface DesktopBrowserSaveRecipeStepRequest extends DesktopSessionRequest {
  selection: BrowserElementSelection
  stepKind?: BrowserRecipeSkeletonStepKind
  recipePath?: string
}

export interface DesktopBrowserSaveRecipeStepResult {
  recipePath: string
  stepId: string
  stepCount: number
}

export interface DesktopBrowserPagePresentationRequest extends DesktopBrowserPageRuntimeRequest {
  webContentsId: number
  navigationHistory?: BrowserNavigationHistoryRestore
}

export interface DesktopBrowserPageLaunchRequest extends DesktopBrowserPageRuntimeRequest {
  url?: string
  executablePath?: string
  userDataDir?: string
  profileDirectory?: string
  useRealKeychain?: boolean
  args?: string[]
  timeoutMs?: number
}

export interface DesktopBrowserPageNavigationRequest
  extends DesktopBrowserPageRuntimeRequest, BrowserPageNavigationOptions {}

export interface DesktopBrowserViewportRequest
  extends DesktopBrowserPageRuntimeRequest, BrowserViewportOptions {}

export interface DesktopBrowserSiteRequest extends DesktopSessionRequest {
  url: string
}

export interface DesktopBrowserScreenshotRequest
  extends DesktopBrowserPageRuntimeRequest, BrowserCaptureScreenshotOptions {}
