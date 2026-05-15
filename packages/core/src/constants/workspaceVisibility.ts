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
  '.data',
  '.git',
  'build',
  'dist',
  'node_modules',
  'out',
]

export const WorkspaceDiscoverySkippedDirectoryNames: string[] = [
  '.git',
  'node_modules',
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

const WorkspaceInternalEntryNameSet = new Set(WorkspaceInternalFileNameList)
const WorkspaceInternalDirectoryNameSet = new Set(WorkspaceInternalDirectoryNameList)
const WorkspaceToolExcludedDirectoryNameSet = new Set(WorkspaceToolExcludedDirectoryNames)
const WorkspaceDiscoverySkippedDirectoryNameSet = new Set(WorkspaceDiscoverySkippedDirectoryNames)
const WorkspaceHiddenDirectoryAllowlistSet = new Set(WorkspaceHiddenDirectoryAllowlist)

export function isInternalWorkspaceEntryName(name: string): boolean {
  return WorkspaceInternalEntryNameSet.has(name)
}

export function isInternalWorkspaceDirectoryName(name: string): boolean {
  return WorkspaceInternalDirectoryNameSet.has(name)
}

export function shouldSkipWorkspaceToolDirectory(name: string): boolean {
  return isInternalWorkspaceDirectoryName(name) || WorkspaceToolExcludedDirectoryNameSet.has(name)
}

export function shouldSkipProjectDiscoveryDirectory(
  name: string,
  excludeNames: ReadonlySet<string>
): boolean {
  if (excludeNames.has(name)) {
    return true
  }

  if (name.startsWith('.') && !WorkspaceHiddenDirectoryAllowlistSet.has(name)) {
    return true
  }

  return WorkspaceDiscoverySkippedDirectoryNameSet.has(name)
}

export function shouldSkipSystemSearchEntry(
  name: string,
  isDirectory: boolean,
  includeHidden: boolean,
  unrestricted = false
): boolean {
  if (unrestricted) {
    return false
  }

  if (!isDirectory && isInternalWorkspaceEntryName(name)) {
    return true
  }

  if (isDirectory && isInternalWorkspaceDirectoryName(name)) {
    return true
  }

  if (!includeHidden && name.startsWith('.')) {
    return true
  }

  if (isDirectory && WorkspaceDiscoverySkippedDirectoryNameSet.has(name)) {
    return true
  }

  return false
}
