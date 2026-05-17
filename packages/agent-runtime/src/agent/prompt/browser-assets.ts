import { logRuntime } from '@velaros/core/logger'
import type {
  BrowserSiteContext,
  BrowserWorkspaceArtifactKind,
  WorkspaceFileEntry,
} from '@velaros/core/types'

const log = logRuntime.tag('BrowserAssetsPrompt')

interface BrowserWorkspaceAssetFileApi {
  listFiles(options: {
    path?: string
    recursive?: boolean
    maxDepth?: number
    limit?: number
  }): Promise<WorkspaceFileEntry[]>
}

const BrowserArtifactDirectories: Array<{
  kind: BrowserWorkspaceArtifactKind
  directory: string
  label: string
}> = [
  { kind: 'page', directory: 'pages', label: 'page snapshots' },
  { kind: 'recipe', directory: 'recipes', label: 'recipe skeletons' },
  { kind: 'run', directory: 'runs', label: 'recipe runs' },
  { kind: 'extract', directory: 'extracts', label: 'extracts' },
  { kind: 'note', directory: 'notes', label: 'notes' },
]

interface BrowserWorkspaceAssetGroup {
  kind: BrowserWorkspaceArtifactKind
  label: string
  count: number
  paths: string[]
}

interface BrowserWorkspaceAssetSummary {
  siteUrl: string
  workspaceRoot: string
  groups: BrowserWorkspaceAssetGroup[]
}

function toRelativeBrowserPath(entry: WorkspaceFileEntry, context: BrowserSiteContext): string {
  const rootPrefix = context.workspaceRoot.replace(/\/+$/g, '')
  if (entry.path === rootPrefix) {
    return '.'
  }

  if (entry.path.startsWith(`${rootPrefix}/`)) {
    return entry.path.slice(rootPrefix.length + 1)
  }

  return entry.path.replace(/^\/+/, '')
}

async function listBrowserArtifactGroup(
  browser: BrowserWorkspaceAssetFileApi,
  context: BrowserSiteContext,
  group: (typeof BrowserArtifactDirectories)[number],
  limitPerGroup: number
): Promise<Nullable<BrowserWorkspaceAssetGroup>> {
  try {
    const entries = await browser.listFiles({
      path: group.directory,
      recursive: true,
      maxDepth: 3,
      limit: limitPerGroup,
    })
    const filePaths = entries
      .filter((entry) => entry.type === 'file')
      .map((entry) => toRelativeBrowserPath(entry, context))
      .filter((path) => path.startsWith(`${group.directory}/`))
      .slice(0, limitPerGroup)

    if (!filePaths.length) {
      return null
    }

    return {
      kind: group.kind,
      label: group.label,
      count: filePaths.length,
      paths: filePaths,
    }
  } catch (error) {
    log.debug('列出浏览器 workspace artifact 失败，跳过该 artifact 分组', {
      group: group.kind,
      directory: group.directory,
      workspaceRoot: context.workspaceRoot,
      error: String(error),
    })
    return null
  }
}

async function summarizeBrowserAssets(
  browser: BrowserWorkspaceAssetFileApi,
  context: BrowserSiteContext,
  options: {
    limitPerGroup?: number
  } = {}
): Promise<Nullable<BrowserWorkspaceAssetSummary>> {
  const limitPerGroup = options.limitPerGroup ?? 4
  const groups = (
    await Promise.all(
      BrowserArtifactDirectories.map((group) =>
        listBrowserArtifactGroup(browser, context, group, limitPerGroup)
      )
    )
  ).filter((group): group is BrowserWorkspaceAssetGroup => !!group)

  if (!groups.length) {
    return null
  }

  return {
    siteUrl: context.url,
    workspaceRoot: context.workspaceRoot,
    groups,
  }
}

export { summarizeBrowserAssets }
export type {
  BrowserWorkspaceAssetFileApi,
  BrowserWorkspaceAssetGroup,
  BrowserWorkspaceAssetSummary,
}
export { summarizeBrowserAssets as summarizeBrowserWorkspaceAssets }
