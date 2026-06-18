export const WorkspaceInternalEntryNames = {
  CHAT_SESSION_PAYLOADS: '.velaros-chat-payloads.json',
  CHAT_RETRIEVAL_INDEX: '.velaros-context-retrieval-index.json',
} as const

export const WorkspaceInternalDirectoryNames = {
  BROWSER_WORKSPACES: '.velaros-browser',
} as const

const WorkspaceInternalFileNameList: string[] = Object.values(WorkspaceInternalEntryNames)
export const WorkspaceInternalDirectoryNameList: string[] = Object.values(
  WorkspaceInternalDirectoryNames
)
export const WorkspaceInternalEntryNameList: string[] = [
  ...WorkspaceInternalFileNameList,
  ...WorkspaceInternalDirectoryNameList,
]

export const WorkspaceToolExcludedDirectoryNames: string[] = [
  '.codegraph',
  '.data',
  '.git',
  'build',
  'dist',
  'node_modules',
  'out',
]

export const WorkspaceDiscoverySkippedDirectoryNames: string[] = [
  '.codegraph',
  '.git',
  '.hg',
  '.jj',
  '.svn',
  'node_modules',
  'vendor',
  '.venv',
  '__pycache__',
  '.mypy_cache',
  '.pytest_cache',
  '.next',
  '.nuxt',
  '.turbo',
  '.cache',
  '.data',
  'dist',
  'build',
  'out',
  'coverage',
  '.idea',
  '.vscode',
  'Library',
]

export const WorkspaceHiddenDirectoryAllowlist: string[] = ['.xcodeproj', '.xcworkspace']
export const MacosTccProtectedSearchDirectoryNames: string[] = [
  'Music',
  'Pictures',
  'Movies',
  'Library',
]

export interface SystemSearchProtectedDirectoryInput {
  platform: string
  homeDir: string
  rootPath: string
  candidatePath: string
}

export const WorkspaceInternalEntryNameSet = new Set(WorkspaceInternalFileNameList)
export const WorkspaceInternalDirectoryNameSet = new Set(WorkspaceInternalDirectoryNameList)
const WorkspaceToolExcludedDirectoryNameSet = new Set(WorkspaceToolExcludedDirectoryNames)
const WorkspaceDiscoverySkippedDirectoryNameSet = new Set(WorkspaceDiscoverySkippedDirectoryNames)
const WorkspaceHiddenDirectoryAllowlistSet = new Set(WorkspaceHiddenDirectoryAllowlist)

export function shouldSkipWorkspaceToolDirectory(name: string): boolean {
  return WorkspaceInternalDirectoryNameSet.has(name) || WorkspaceToolExcludedDirectoryNameSet.has(name)
}

export function shouldSkipProjectDiscoveryDirectory(
  name: string,
  excludeNames: ReadonlySet<string>
): boolean {
  if (excludeNames.has(name)) return true

  if (name.startsWith('.') && !WorkspaceHiddenDirectoryAllowlistSet.has(name)) return true

  return WorkspaceDiscoverySkippedDirectoryNameSet.has(name)
}

export function shouldSkipSystemSearchEntry(
  name: string,
  isDirectory: boolean,
  includeHidden: boolean,
  unrestricted = false
): boolean {
  if (unrestricted) return false

  if (!isDirectory && WorkspaceInternalEntryNameSet.has(name)) return true

  if (isDirectory && WorkspaceInternalDirectoryNameSet.has(name)) return true

  if (!includeHidden && name.startsWith('.')) return true

  if (isDirectory && WorkspaceDiscoverySkippedDirectoryNameSet.has(name)) return true

  return false
}

export function shouldSkipSystemSearchProtectedDirectory(
  input: SystemSearchProtectedDirectoryInput
): boolean {
  if (input.platform !== 'darwin') return false

  const rootPath = normalizePolicyPath(input.rootPath)
  const candidatePath = normalizePolicyPath(input.candidatePath)
  if (candidatePath === rootPath) return false

  const homeDir = normalizePolicyPath(input.homeDir)
  return MacosTccProtectedSearchDirectoryNames.some(
    (name) => candidatePath === normalizePolicyPath(`${homeDir}/${name}`)
  )
}

function normalizePolicyPath(path: string): string {
  const normalized = path.replaceAll('\\', '/').replace(/\/+/gu, '/')
  if (normalized.length <= 1) return normalized
  return normalized.replace(/\/+$/u, '')
}
