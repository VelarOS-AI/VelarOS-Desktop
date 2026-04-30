import type { WorkspaceRootEntry } from '@shared/types'

export function isAbsoluteWorkspacePath(path: string): boolean {
  const normalized = path.trim()

  return (
    normalized.startsWith('/') ||
    normalized.startsWith('\\\\') ||
    /^[A-Za-z]:[\\/]/.test(normalized)
  )
}

function normalizePathForMatch(path: string): string {
  return path.trim().replaceAll('\\', '/').replace(/\/+$/, '')
}

function looksLikeShellCommandText(value: string): boolean {
  const normalized = value.trim()

  return (
    /(?:^|\s)(?:cd|node|npm|npx|pnpm|yarn|bun|python|python3|sh|bash|zsh|git)\s/.test(normalized) ||
    /(?:&&|\|\||[;|<>`])/.test(normalized)
  )
}

function readCompactPathSuffix(path: string): string | null {
  const normalizedPath = normalizePathForMatch(path)
  const asciiIndex = normalizedPath.indexOf('...')
  const unicodeIndex = normalizedPath.indexOf('…')
  const compactIndex =
    asciiIndex >= 0 && unicodeIndex >= 0
      ? Math.min(asciiIndex, unicodeIndex)
      : Math.max(asciiIndex, unicodeIndex)

  if (compactIndex < 0) {
    return null
  }

  const markerLength = normalizedPath.startsWith('...', compactIndex) ? 3 : 1
  const suffix = normalizedPath.slice(compactIndex + markerLength).replace(/^\/+/, '')

  return suffix.isBlank ? null : suffix
}

function findCandidateByCompactSuffix(
  path: string,
  candidatePaths: readonly string[]
): string | null {
  const suffix = readCompactPathSuffix(path)
  if (!suffix) {
    return null
  }

  const normalizedSuffix = normalizePathForMatch(suffix)
  const matchingCandidate = candidatePaths.find((candidate) => {
    const normalizedCandidate = normalizePathForMatch(candidate)

    return (
      normalizedCandidate === normalizedSuffix ||
      normalizedCandidate.endsWith(`/${normalizedSuffix}`)
    )
  })

  return matchingCandidate?.trim() || null
}

function resolveCompactPathFromRoot(path: string, workspaceRoot?: string | null): string | null {
  const suffix = readCompactPathSuffix(path)
  const normalizedRoot = workspaceRoot?.trim()

  if (!suffix || !normalizedRoot || !isAbsoluteWorkspacePath(normalizedRoot)) {
    return null
  }

  const rootSegments = normalizePathForMatch(normalizedRoot).split('/').filter(Boolean)
  const suffixSegments = normalizePathForMatch(suffix).split('/').filter(Boolean)
  const maxOverlap = Math.min(rootSegments.length, suffixSegments.length)

  for (let overlap = maxOverlap; overlap > 0; overlap -= 1) {
    const rootTail = rootSegments.slice(rootSegments.length - overlap)
    const suffixHead = suffixSegments.slice(0, overlap)

    if (rootTail.every((segment, index) => segment === suffixHead[index])) {
      const remainder = suffixSegments.slice(overlap)
      const root = normalizedRoot.replace(/[\\/]+$/, '')
      const separator = root.includes('\\') && !root.includes('/') ? '\\' : '/'

      return remainder.length ? `${root}${separator}${remainder.join(separator)}` : root
    }
  }

  return null
}

export function resolveWorkspacePath(
  path: string,
  workspaceRoot?: string | null,
  candidatePaths: readonly string[] = []
): string {
  const normalizedPath = path.trim()
  const normalizedRoot = workspaceRoot?.trim()
  const candidatePath = findCandidateByCompactSuffix(normalizedPath, candidatePaths)
  const compactWorkspacePath = resolveCompactPathFromRoot(normalizedPath, normalizedRoot)

  if (candidatePath) {
    return candidatePath
  }

  if (compactWorkspacePath) {
    return compactWorkspacePath
  }

  if (
    !normalizedPath ||
    isAbsoluteWorkspacePath(normalizedPath) ||
    normalizedPath.startsWith('~/') ||
    looksLikeShellCommandText(normalizedPath) ||
    !normalizedRoot
  ) {
    return normalizedPath
  }

  const root = normalizedRoot.replace(/[\\/]+$/, '')
  const relativePath = normalizedPath.replace(/^[\\/]+/, '')
  const separator = root.includes('\\') && !root.includes('/') ? '\\' : '/'

  return `${root}${separator}${relativePath}`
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

function getRelativePath(path: string, root: string): string {
  const normalizedPath = normalizePathForMatch(path)
  const normalizedRoot = normalizePathForMatch(root)

  if (normalizedPath === normalizedRoot) {
    return '.'
  }

  return normalizedPath.slice(normalizedRoot.length).replace(/^\/+/, '')
}

function getWorkspaceRootName(root: WorkspaceRootEntry): string {
  if (root.source === 'session') {
    return 'session'
  }

  const normalizedRoot = normalizePathForMatch(root.path)
  const segments = normalizedRoot.split('/').filter(Boolean)

  return segments.last ?? normalizedRoot
}

function formatWorkspacePath(path: string, root: WorkspaceRootEntry): string {
  const workspaceName = getWorkspaceRootName(root)
  const relativePath = getRelativePath(path, root.path)

  return relativePath === '.' ? workspaceName : `${workspaceName}/${relativePath}`
}

function getRootTextCandidates(root: WorkspaceRootEntry): string[] {
  const normalizedRoot = root.path.trim().replace(/[\\/]+$/, '')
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
  const formattedText = getSortedWorkspaceRoots(workspaceRoots).reduce((currentText, root) => {
    return getRootTextCandidates(root).reduce(
      (nextText, rootText) => replaceEmbeddedRoot(nextText, root, rootText),
      currentText
    )
  }, text)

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
    !isAbsoluteWorkspacePath(normalizedPath)
  ) {
    return formatEmbeddedWorkspacePathsForDisplay(normalizedPath, workspaceRoots)
  }

  const sessionRoot = getSortedWorkspaceRoots(workspaceRoots, 'session').find((root) =>
    isPathInsideRoot(normalizedPath, root.path)
  )

  if (sessionRoot) {
    return formatWorkspacePath(normalizedPath, sessionRoot)
  }

  const projectRoot = getSortedWorkspaceRoots(workspaceRoots, 'user').find((root) =>
    isPathInsideRoot(normalizedPath, root.path)
  )

  if (projectRoot) {
    return formatWorkspacePath(normalizedPath, projectRoot)
  }

  return normalizedPath
}
