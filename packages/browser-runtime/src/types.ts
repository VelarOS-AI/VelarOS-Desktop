import type {
  BrowserColorScheme as CoreBrowserColorScheme,
  BrowserEmulationOptions as CoreBrowserEmulationOptions,
  BrowserEmulationResult as CoreBrowserEmulationResult,
  BrowserGeolocationOptions as CoreBrowserGeolocationOptions,
  BrowserGeolocationState as CoreBrowserGeolocationState,
  BrowserNetworkControlOptions as CoreBrowserNetworkControlOptions,
  BrowserNetworkControlResult as CoreBrowserNetworkControlResult,
  BrowserNetworkMockResponse as CoreBrowserNetworkMockResponse,
  BrowserReducedMotion as CoreBrowserReducedMotion,
} from '@velaros/core/types'

export interface BrowserSiteContext {
  url: string
  workspaceRoot: string
}

export type BrowserWorkspaceArtifactKind = 'page' | 'recipe' | 'extract' | 'note' | 'run' | 'download'
export type BrowserWorkspaceArtifactFormat = 'json' | 'text' | 'markdown' | 'html'

export interface BrowserWorkspaceManifest {
  version: 1
  siteUrl: string
  siteOrigin: Nullable<string>
  workspaceRoot: string
  directories: Record<BrowserWorkspaceArtifactKind, string>
  createdAt: number
  lastActivatedAt: number
}

export interface BrowserWorkspaceArtifactRecord {
  kind: BrowserWorkspaceArtifactKind
  format: BrowserWorkspaceArtifactFormat
  path: string
  relativePath: string
  bytes: number
  savedAt: number
}

export interface BrowserElementFrameHint {
  css: Nullable<string>
  name: Nullable<string>
  title: Nullable<string>
  url: Nullable<string>
}

export interface BrowserElementTargetHint {
  /** 来自最近一次页面 snapshot/inspection 的短引用，如 @e3。 */
  ref?: LooseOptional<string>
  css: Nullable<string>
  role: Nullable<string>
  text: Nullable<string>
  name: Nullable<string>
  frame?: LooseOptional<BrowserElementFrameHint>
  attributes: Record<string, string>
}

export interface BrowserPageHeading {
  level: number
  text: string
}

export interface BrowserPageLink {
  text: string
  href: string
  target: Nullable<BrowserElementTargetHint>
}

export type BrowserPageActionRole =
  | 'button'
  | 'submit'
  | 'link'
  | 'combobox'
  | 'option'
  | 'menuitem'

export interface BrowserPageAction {
  text: string
  role: BrowserPageActionRole
  target: Nullable<BrowserElementTargetHint>
}

export interface BrowserPageFormField {
  label: string
  type: string
  name: Nullable<string>
  placeholder: Nullable<string>
  required: boolean
  target: Nullable<BrowserElementTargetHint>
}

export type BrowserPageSnapshotSource = 'dom-inspection' | 'cdp-accessibility'

export interface BrowserPageSnapshot {
  mode: 'compact'
  source: BrowserPageSnapshotSource
  lines: string[]
  refCount: number
  truncated: boolean
}

export interface BrowserPageInspection {
  url: string
  title: string
  metaDescription: Nullable<string>
  text: string
  textTruncated: boolean
  html?: string
  htmlTruncated?: boolean
  headings: BrowserPageHeading[]
  links: BrowserPageLink[]
  actions: BrowserPageAction[]
  formFields: BrowserPageFormField[]
  snapshot?: BrowserPageSnapshot
  capturedAt: number
}

export interface BrowserRecipeSkeletonLink {
  text: string
  href: string
  target: Nullable<BrowserElementTargetHint>
}

export type BrowserPageNavigationAction = 'back' | 'forward' | 'reload' | 'goto'

export type BrowserPageScrollDirection = 'up' | 'down' | 'left' | 'right' | 'top' | 'bottom'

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

export interface BrowserRecipeSkeletonStepInput {
  name: string
  label: string
  type: string
  required: boolean
}

export interface BrowserRecipeSkeletonStep {
  id: string
  kind: BrowserRecipeSkeletonStepKind
  title: string
  instruction: string
  heading?: string
  href?: string
  text?: string
  target?: LooseOptional<BrowserElementTargetHint>
  input?: BrowserRecipeSkeletonStepInput
  condition?: string
  retryCount?: number
  navigationAction?: BrowserPageNavigationAction
  direction?: BrowserPageScrollDirection
  amount?: number
  scrollX?: number
  scrollY?: number
  selector?: string
  visible?: boolean
  timeoutMs?: number
  maxRows?: number
  tableIndex?: number
  maxItems?: number
}

export interface BrowserRecipeSkeleton {
  version: 1
  url: string
  title: string
  summary: string
  sourceSnapshotPath: Nullable<string>
  sectionHeadings: string[]
  primaryLinks: BrowserRecipeSkeletonLink[]
  inputs: BrowserRecipeSkeletonStepInput[]
  suggestedSteps: BrowserRecipeSkeletonStep[]
  generatedAt: number
}

export type BrowserTargetActionKind =
  | 'click'
  | 'fill'
  | 'select'
  | 'clear'
  | 'select_all'
  | 'scroll_into_view'
  | 'focus'
  | 'hover'
  | 'check'
  | 'uncheck'

export type BrowserTargetActionValue = string | string[]

export interface BrowserTargetActionOptions {
  action: BrowserTargetActionKind
  target: BrowserElementTargetHint
  value?: BrowserTargetActionValue
}

export interface BrowserDragOptions {
  source: BrowserElementTargetHint
  target: BrowserElementTargetHint
  steps?: number
  waitForNavigation?: boolean
}

export interface BrowserDragEndpointResult {
  matched: boolean
  selector: Nullable<string>
  text: Nullable<string>
  point: Nullable<{ x: number; y: number }>
}

export type BrowserDragFailureReason =
  | 'source-not-found'
  | 'target-not-found'
  | 'not-interactable'

export interface BrowserDragResult {
  url: string
  matched: boolean
  source: BrowserDragEndpointResult
  target: BrowserDragEndpointResult
  startX: Nullable<number>
  startY: Nullable<number>
  endX: Nullable<number>
  endY: Nullable<number>
  steps: number
  failureReason: Nullable<BrowserDragFailureReason>
  capturedAt: number
}

export interface BrowserPageScrollOptions {
  direction?: BrowserPageScrollDirection
  amount?: number
  x?: number
  y?: number
}

export interface BrowserElementQueryOptions {
  selector: string
  attributes?: string[]
  includeHtml?: boolean
  limit?: number
  maxTextChars?: number
  maxHtmlChars?: number
}

export interface BrowserWaitForSelectorOptions {
  selector: string
  state?: BrowserWaitForSelectorState
  visible?: boolean
  timeoutMs?: number
}

export type BrowserWaitForSelectorState = 'attached' | 'visible' | 'hidden' | 'detached'

export type BrowserPageWaitLoadState = 'domcontentloaded' | 'load' | 'networkidle'

export interface BrowserPageWaitOptions {
  durationMs?: number
  loadState?: BrowserPageWaitLoadState
  urlPattern?: string
  functionExpression?: string
  text?: string
  timeoutMs?: number
}

export type BrowserNetworkControlOptions = CoreBrowserNetworkControlOptions
export type BrowserNetworkMockResponse = CoreBrowserNetworkMockResponse
export type BrowserNetworkControlResult = CoreBrowserNetworkControlResult
export type BrowserColorScheme = CoreBrowserColorScheme
export type BrowserReducedMotion = CoreBrowserReducedMotion
export type BrowserGeolocationOptions = CoreBrowserGeolocationOptions
export type BrowserGeolocationState = CoreBrowserGeolocationState
export type BrowserEmulationOptions = CoreBrowserEmulationOptions
export type BrowserEmulationResult = CoreBrowserEmulationResult

export interface BrowserPageStorageOptions {
  includeLocalStorage?: boolean
  includeSessionStorage?: boolean
  includeCookies?: boolean
  storageScope?: BrowserStorageScope
  cookieScope?: BrowserCookieScope
  limit?: number
  maxValueChars?: number
}

export type BrowserStorageScope = 'current-origin' | 'all-origins'

export type BrowserCookieScope = 'current-url' | 'all'

export type BrowserEvaluateScriptMode = 'expression' | 'function-body'

export interface BrowserEvaluateScriptOptions {
  script: string
  mode?: BrowserEvaluateScriptMode
  timeoutMs?: number
  maxResultChars?: number
}

export interface WorkspaceFileEntry {
  path: string
  type: 'file' | 'directory'
}

export interface WorkspaceListOptions {
  path?: string
  recursive?: boolean
  maxDepth?: number
  limit?: number
}

export interface WorkspaceReadFileResult {
  path: string
  content: string
  totalLines: number
  startLine: number
  endLine: number
  totalChars: number
  returnedChars: number
  truncated: boolean
  hasMore?: boolean
  remainingLines?: number
  nextStartLine?: LooseOptional<number>
}

export interface WorkspaceWriteFileResult {
  path: string
  bytes: number
  created: boolean
  changed: boolean
  message?: string
  change?: unknown
}

export interface WorkspaceWriteFileOptions {
  overwrite?: boolean
}
