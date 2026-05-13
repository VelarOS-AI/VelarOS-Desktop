export interface BrowserSiteContext {
  url: string
  workspaceRoot: string
}

export type BrowserWorkspaceArtifactKind = 'page' | 'recipe' | 'extract' | 'note' | 'run'
export type BrowserWorkspaceArtifactFormat = 'json' | 'text' | 'markdown' | 'html'

export interface BrowserWorkspaceManifest {
  version: 1
  siteUrl: string
  siteOrigin: string | null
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
  css: string | null
  role: string | null
  text: string | null
  name: string | null
  attributes: Record<string, string>
}

export interface BrowserPageHeading {
  level: number
  text: string
}

export interface BrowserPageLink {
  text: string
  href: string
  target: BrowserElementTargetHint | null
}

export interface BrowserPageAction {
  text: string
  role: 'button' | 'submit' | 'link'
  target: BrowserElementTargetHint | null
}

export interface BrowserPageFormField {
  label: string
  type: string
  name: string | null
  placeholder: string | null
  required: boolean
  target: BrowserElementTargetHint | null
}

export interface BrowserPageInspection {
  url: string
  title: string
  metaDescription: string | null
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
  target: BrowserElementTargetHint | null
}

export type BrowserRecipeSkeletonStepKind =
  | 'review_page'
  | 'review_section'
  | 'click_action'
  | 'fill_field'
  | 'follow_link'
  | 'extract_links'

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
  target?: BrowserElementTargetHint | null
  input?: BrowserRecipeSkeletonStepInput
  condition?: string
  retryCount?: number
}

export interface BrowserRecipeSkeleton {
  version: 1
  url: string
  title: string
  summary: string
  sourceSnapshotPath: string | null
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

export type BrowserPageScrollDirection = 'up' | 'down' | 'left' | 'right' | 'top' | 'bottom'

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
  nextStartLine?: number | null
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
