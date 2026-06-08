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

export interface BrowserElementTargetHint {
  css: Nullable<string>
  role: Nullable<string>
  text: Nullable<string>
  name: Nullable<string>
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

export interface BrowserPageAction {
  text: string
  role: 'button' | 'submit' | 'link'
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

export type BrowserTargetActionKind = 'click' | 'fill'

export interface BrowserTargetActionOptions {
  action: BrowserTargetActionKind
  target: BrowserElementTargetHint
  value?: string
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
  visible?: boolean
  timeoutMs?: number
}

export interface BrowserPageStorageOptions {
  includeLocalStorage?: boolean
  includeSessionStorage?: boolean
  includeCookies?: boolean
  limit?: number
  maxValueChars?: number
}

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
