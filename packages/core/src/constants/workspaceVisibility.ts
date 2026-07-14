// v6 存储布局起，app 私有存档（archive/）物理上在模型执行根之外，
// 「内部保留名黑名单」机制整体退役——可见性由目录结构表达，不再靠名单遮掩。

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

const WorkspaceToolExcludedDirectoryNameSet = new Set(WorkspaceToolExcludedDirectoryNames)
const WorkspaceDiscoverySkippedDirectoryNameSet = new Set(WorkspaceDiscoverySkippedDirectoryNames)
const WorkspaceHiddenDirectoryAllowlistSet = new Set(WorkspaceHiddenDirectoryAllowlist)

export function shouldSkipWorkspaceToolDirectory(name: string): boolean {
  return WorkspaceToolExcludedDirectoryNameSet.has(name)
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
