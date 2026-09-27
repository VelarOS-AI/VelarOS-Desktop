import type {
  BrowserUserScriptRunAt,
  BrowserUserScriptWorld,
} from '@velaros-ai/velaros/browser/contracts'

type BrowserUserScriptOrigin = 'user' | 'agent' | 'imported'
export type BrowserUserScriptInjectionStatus = 'idle' | 'injected' | 'skipped' | 'error'

interface BrowserUserScriptSummary {
  id: string
  name: string
  description?: string
  version?: string
  enabled: boolean
  position: number
  matches: string[]
  excludeMatches?: string[]
  runAt: BrowserUserScriptRunAt
  world: BrowserUserScriptWorld
  origin: BrowserUserScriptOrigin
  updatedAt?: number
  injectionStatus?: BrowserUserScriptInjectionStatus
  lastInjectedAt?: number
  lastError?: string
  matchesCurrentUrl: boolean
}

export interface BrowserUserScriptsOverview {
  globalEnabled: boolean
  currentUrl?: string
  scripts: BrowserUserScriptSummary[]
}

export interface BrowserUserScriptEditorDraft {
  id?: string
  name: string
  description: string
  version: string
  enabled: boolean
  origin: BrowserUserScriptOrigin
  matches: string[]
  excludeMatches: string[]
  runAt: BrowserUserScriptRunAt
  world: BrowserUserScriptWorld
  source: string
}

export interface BrowserUserScriptsPanelController {
  overview: BrowserUserScriptsOverview
  isLoading: boolean
  error: Nullable<string>
  busyScriptId?: LooseOptional<string>
  refresh: () => Promise<void> | void
  setGlobalEnabled: (enabled: boolean) => Promise<void> | void
  setScriptEnabled: (scriptId: string, enabled: boolean) => Promise<void> | void
  moveScript: (scriptId: string, direction: 'up' | 'down') => Promise<void> | void
  importFile: (file: File) => Promise<void> | void
  loadScriptDraft: (scriptId: string) => Promise<BrowserUserScriptEditorDraft>
  /** 保存（新建或更新），交回脚本的 id。 */
  saveScript: (draft: BrowserUserScriptEditorDraft) => Promise<string>
  deleteScript: (scriptId: string) => Promise<void> | void
  runScriptNow: (scriptId: string) => Promise<void> | void
}

export type BrowserUserScriptsPanelFilter = 'current-site' | 'all' | 'errors'

interface BrowserUserScriptRiskSummary {
  broadMatch: boolean
  mainWorld: boolean
}

export function filterBrowserUserScripts(
  scripts: BrowserUserScriptSummary[],
  filter: BrowserUserScriptsPanelFilter
): BrowserUserScriptSummary[] {
  switch (filter) {
    case 'all':
      return scripts
    case 'errors':
      return scripts.filter((script) => !!script.lastError)
    case 'current-site':
      return scripts.filter((script) => script.matchesCurrentUrl)
  }
}

export function summarizeBrowserUserScriptRisk(
  script: Pick<BrowserUserScriptSummary, 'matches' | 'world'>
): BrowserUserScriptRiskSummary {
  const normalizedMatches = script.matches.map((pattern) => pattern.trim().toLowerCase())
  const broadMatch = normalizedMatches.some(
    (pattern) =>
      pattern === '<all_urls>' ||
      pattern === '*://*/*' ||
      pattern === 'http://*/*' ||
      pattern === 'https://*/*'
  )

  return {
    broadMatch,
    mainWorld: script.world === 'main',
  }
}

export function createBrowserUserScriptDraft(currentUrl = ''): BrowserUserScriptEditorDraft {
  const currentOrigin = currentUrl.match(/^(https?:\/\/[^/]+)/i)?.[1]
  const currentSitePattern = currentOrigin ? `${currentOrigin}/*` : 'https://example.com/*'

  return {
    name: '',
    description: '',
    version: '1.0.0',
    enabled: true,
    origin: 'user',
    matches: [currentSitePattern],
    excludeMatches: [],
    runAt: 'document-idle',
    world: 'isolated',
    source: '// 在这里编写页面脚本。\n',
  }
}

export function createImportedBrowserUserScriptDraft(
  fileName: string,
  source: string,
  currentUrl = ''
): BrowserUserScriptEditorDraft {
  const fallbackName = fileName.replace(/\.js$/i, '') || 'Imported script'
  return {
    ...createBrowserUserScriptDraft(currentUrl),
    name: fallbackName,
    enabled: false,
    origin: 'imported',
    source,
  }
}
