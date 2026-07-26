import { isBlank, isEmpty } from '@velaros-ai/core'
import { systemPlatformCompatibility as platformCompatibility } from '@velaros-ai/system-tools/platform-compatibility'
import { type WorkspaceRootEntry, WorkspaceRootSource } from '@velaros-ai/workspace/contracts'

function normalizePathForMatch(path: string): string {
  return platformCompatibility.normalizePathTextForComparison(path)
}

function looksLikeShellCommandText(value: string): boolean {
  const normalized = value.trim()

  return (
    /(?:^|\s)(?:cd|node|npm|npx|pnpm|yarn|bun|python|python3|sh|bash|zsh|git)\s/.test(normalized) ||
    /(?:&&|\|\||[;|<>`])/.test(normalized)
  )
}

function readCompactPathSuffix(path: string): Nullable<string> {
  const normalizedPath = normalizePathForMatch(path)
  const asciiIndex = normalizedPath.indexOf('...')
  const unicodeIndex = normalizedPath.indexOf('…')
  const compactIndex =
    asciiIndex >= 0 && unicodeIndex >= 0
      ? Math.min(asciiIndex, unicodeIndex)
      : Math.max(asciiIndex, unicodeIndex)

  if (compactIndex < 0) return null

  const markerLength = normalizedPath.startsWith('...', compactIndex) ? 3 : 1
  const suffix = normalizedPath.slice(compactIndex + markerLength).replace(/^\/+/, '')

  return isBlank(suffix) ? null : suffix
}

function findCandidateByCompactSuffix(
  path: string,
  candidatePaths: readonly string[]
): Nullable<string> {
  const suffix = readCompactPathSuffix(path)
  const normalizedPath = normalizePathForMatch(path)
  const hasPathSeparator = /[\\/]/.test(path)

  if (!suffix && (hasPathSeparator || isBlank(normalizedPath))) return null

  const normalizedSuffix = suffix ? normalizePathForMatch(suffix) : normalizedPath
  const matchingCandidate = candidatePaths.find((candidate) => {
    const normalizedCandidate = normalizePathForMatch(candidate)

    return (
      normalizedCandidate === normalizedSuffix ||
      normalizedCandidate.endsWith(`/${normalizedSuffix}`)
    )
  })

  return matchingCandidate?.trim() || null
}

function resolveCompactPathFromRoot(path: string, workspaceRoot?: string): Nullable<string> {
  const suffix = readCompactPathSuffix(path)
  const normalizedRoot = workspaceRoot?.trim()

  if (!suffix || !normalizedRoot || !platformCompatibility.isAbsolutePathText(normalizedRoot))
    return null

  const rootSegments = normalizePathForMatch(normalizedRoot)
    .split('/')
    .filter((value) => !!value)
  const suffixSegments = normalizePathForMatch(suffix)
    .split('/')
    .filter((value) => !!value)
  const maxOverlap = Math.min(rootSegments.length, suffixSegments.length)

  for (let overlap = maxOverlap; overlap > 0; overlap -= 1) {
    const rootTail = rootSegments.slice(rootSegments.length - overlap)
    const suffixHead = suffixSegments.slice(0, overlap)

    if (rootTail.every((segment, index) => segment === suffixHead[index])) {
      const remainder = suffixSegments.slice(overlap)
      const root = platformCompatibility.trimTrailingPathTextSeparators(normalizedRoot)
      const separator = platformCompatibility.choosePathTextSeparator(root)

      return !isEmpty(remainder) ? `${root}${separator}${remainder.join(separator)}` : root
    }
  }

  return null
}

export function resolveWorkspacePath(
  path: string,
  workspaceRoot?: LooseOptional<string>,
  candidatePaths: readonly string[] = []
): string {
  const normalizedPath = path.trim()
  const normalizedRoot = workspaceRoot?.trim()
  const candidatePath = findCandidateByCompactSuffix(normalizedPath, candidatePaths)
  const compactWorkspacePath = resolveCompactPathFromRoot(normalizedPath, normalizedRoot)

  if (candidatePath) return candidatePath

  if (compactWorkspacePath) return compactWorkspacePath

  if (
    !normalizedPath ||
    platformCompatibility.isAbsolutePathText(normalizedPath) ||
    /^~[\\/]/.test(normalizedPath) ||
    looksLikeShellCommandText(normalizedPath) ||
    !normalizedRoot
  )
    return normalizedPath

  return platformCompatibility.joinPathText(
    normalizedRoot,
    platformCompatibility.stripLeadingPathTextSeparators(normalizedPath)
  )
}

function isPathInsideRoot(path: string, root: string): boolean {
  const normalizedPath = normalizePathForMatch(path)
  const normalizedRoot = normalizePathForMatch(root)

  return normalizedPath === normalizedRoot || normalizedPath.startsWith(`${normalizedRoot}/`)
}

function compareRootLengthDescending(left: WorkspaceRootEntry, right: WorkspaceRootEntry): number {
  return normalizePathForMatch(right.path).length - normalizePathForMatch(left.path).length
}

function getSortedWorkspaceRoots(
  workspaceRoots: readonly WorkspaceRootEntry[],
  source?: WorkspaceRootEntry['source']
): WorkspaceRootEntry[] {
  return [...workspaceRoots]
    .filter((root) => root.path.trim() && (!source || root.source === source))
    .sort(compareRootLengthDescending)
}

export function findWorkspaceRootForPath(
  path: string,
  workspaceRoots: readonly WorkspaceRootEntry[],
  source?: WorkspaceRootEntry['source']
): Nullable<WorkspaceRootEntry> {
  const normalizedPath = path.trim()
  if (
    !normalizedPath ||
    looksLikeShellCommandText(normalizedPath) ||
    !platformCompatibility.isAbsolutePathText(normalizedPath)
  )
    return null

  return (
    getSortedWorkspaceRoots(workspaceRoots, source).find(
      (root) => root.exists && isPathInsideRoot(normalizedPath, root.path)
    ) ?? null
  )
}

function getRelativePath(path: string, root: string): string {
  const normalizedPath = normalizePathForMatch(path)
  const normalizedRoot = normalizePathForMatch(root)

  if (normalizedPath === normalizedRoot) return '.'

  return normalizedPath.slice(normalizedRoot.length).replace(/^\/+/, '')
}

function getWorkspaceRootName(root: WorkspaceRootEntry): string {
  return platformCompatibility.getPathTextBaseName(root.path)
}

function formatWorkspacePath(path: string, root: WorkspaceRootEntry): string {
  const workspaceName = getWorkspaceRootName(root)
  const relativePath = getRelativePath(path, root.path)

  return relativePath === '.' ? workspaceName : `${workspaceName}/${relativePath}`
}

function getRootTextCandidates(root: WorkspaceRootEntry): string[] {
  const normalizedRoot = platformCompatibility.trimTrailingPathTextSeparators(root.path)
  const slashNormalizedRoot = normalizePathForMatch(root.path)
  const escapedSpaceRoot = normalizedRoot.replaceAll(' ', '\\ ')

  return Array.from(new Set([normalizedRoot, slashNormalizedRoot, escapedSpaceRoot])).sort(
    (left, right) => right.length - left.length
  )
}

function isEmbeddedRootBoundary(text: string, start: number, end: number): boolean {
  const before = start <= 0 ? '' : text[start - 1]
  const after = end >= text.length ? '' : text[end]
  const hasBeforeBoundary = !before || /[\s"'`([{=]/.test(before)
  const hasAfterBoundary = !after || after === '/' || after === '\\' || /[\s"'`)\]},;:]/.test(after)

  return hasBeforeBoundary && hasAfterBoundary
}

function replaceEmbeddedRoot(text: string, root: WorkspaceRootEntry, rootText: string): string {
  let output = ''
  let searchStart = 0

  while (searchStart < text.length) {
    const matchIndex = text.indexOf(rootText, searchStart)

    if (matchIndex < 0) {
      output += text.slice(searchStart)
      break
    }

    const matchEnd = matchIndex + rootText.length
    if (!isEmbeddedRootBoundary(text, matchIndex, matchEnd)) {
      output += text.slice(searchStart, matchEnd)
      searchStart = matchEnd
      continue
    }

    output += text.slice(searchStart, matchIndex)
    output += formatWorkspacePath(root.path, root)
    searchStart = matchEnd
  }

  return output
}

function formatEmbeddedWorkspacePathsForDisplay(
  text: string,
  workspaceRoots: readonly WorkspaceRootEntry[]
): string {
  const formattedText = getSortedWorkspaceRoots(workspaceRoots).reduce(
    (currentText, root) =>
      getRootTextCandidates(root).reduce(
        (nextText, rootText) => replaceEmbeddedRoot(nextText, root, rootText),
        currentText
      ),
    text
  )

  return looksLikeShellCommandText(text)
    ? normalizeShellCommandForDisplay(formattedText)
    : formattedText
}

function normalizeShellCommandForDisplay(command: string): string {
  return command
    .replace(/(\s*(?:&&|\|\||;|\|)\s*)\\(?:\r?\n|\s+)/g, '$1')
    .replace(/\\\r?\n\s*/g, ' ')
}

export function formatWorkspacePathForDisplay(
  path: string,
  workspaceRoots: readonly WorkspaceRootEntry[] = []
): string {
  const normalizedPath = path.trim()

  if (
    !normalizedPath ||
    looksLikeShellCommandText(normalizedPath) ||
    !platformCompatibility.isAbsolutePathText(normalizedPath)
  )
    return formatEmbeddedWorkspacePathsForDisplay(normalizedPath, workspaceRoots)

  const projectRoot = findWorkspaceRootForPath(
    normalizedPath,
    workspaceRoots,
    WorkspaceRootSource.Project
  )

  if (projectRoot) return formatWorkspacePath(normalizedPath, projectRoot)

  return normalizedPath
}
