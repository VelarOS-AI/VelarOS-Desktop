import type {
  CollaborationOperationInput,
  CollaborationResourceKind,
  ShellCollaborationClassificationInput,
} from './Types'

const ReadonlyGitSubcommands = new Set([
  'branch',
  'diff',
  'grep',
  'log',
  'ls-files',
  'rev-parse',
  'show',
  'status',
])

const GitHeadSubcommands = new Set(['checkout', 'merge', 'pull', 'reset', 'restore', 'switch'])
const GitHistorySubcommands = new Set(['rebase', 'revert'])
const GitIndexSubcommands = new Set(['add', 'commit', 'mv', 'rm'])

function splitShellSegments(command: string): string[] {
  return command
    .split(/\s*(?:&&|\|\||;|\|)\s*/g)
    .map((segment) => segment.trim())
    .filter(Boolean)
}

function tokenize(segment: string): string[] {
  return (
    segment
      .match(/"[^"]*"|'[^']*'|[^\s]+/g)
      ?.map((token) => token.replace(/^['"]|['"]$/g, '')) ?? []
  )
}

function isGitInvocation(tokens: readonly string[]): boolean {
  return tokens[0] === 'git' || tokens.at(-2) === 'git'
}

function getGitSubcommand(tokens: readonly string[]): Nullable<string> {
  const gitIndex = tokens.findIndex((token) => token === 'git')
  if (gitIndex < 0) return null

  for (const token of tokens.slice(gitIndex + 1)) {
    if (!token.startsWith('-')) return token
  }
  return null
}

function hasAnyToken(tokens: readonly string[], candidates: readonly string[]): boolean {
  return tokens.some((token) => candidates.includes(token))
}

function gitResourceKind(
  tokens: readonly string[],
  subcommand: string
): Nullable<CollaborationResourceKind> {
  if (ReadonlyGitSubcommands.has(subcommand)) return null
  if (subcommand === 'push' && hasAnyToken(tokens, ['--force', '--force-with-lease', '-f'])) return 'git-history'
  if (subcommand === 'reset' && hasAnyToken(tokens, ['--hard'])) return 'git-history'
  if (GitHistorySubcommands.has(subcommand)) return 'git-history'
  if (GitHeadSubcommands.has(subcommand)) return 'git-head'
  if (GitIndexSubcommands.has(subcommand) || subcommand === 'stash') return 'git-index'
  if (subcommand === 'clean') return 'workspace-mutate'

  return 'workspace-mutate'
}

function classifyGitSegment(
  segment: string,
  tokens: readonly string[],
  input: ShellCollaborationClassificationInput
): Nullable<CollaborationOperationInput> {
  if (!isGitInvocation(tokens)) return null

  const subcommand = getGitSubcommand(tokens)
  if (!subcommand) return null

  const resourceKind = gitResourceKind(tokens, subcommand)
  if (!resourceKind) return null

  return {
    rootPath: input.rootPath,
    resourceKind,
    operation: segment,
  }
}

function classifyFilesystemSegment(
  segment: string,
  tokens: readonly string[],
  input: ShellCollaborationClassificationInput
): Nullable<CollaborationOperationInput> {
  const executable = tokens[0]
  if (!executable) return null

  if (['cp', 'mkdir', 'mv', 'rm', 'rmdir', 'touch'].includes(executable)) return {
      rootPath: input.rootPath,
      resourceKind: 'workspace-mutate',
      operation: segment,
    }

  if (/[^\d]>{1,2}\s*\S+/.test(segment)) return {
      rootPath: input.rootPath,
      resourceKind: 'workspace-mutate',
      operation: segment,
    }

  return null
}

function classifyShellCollaborationOperations(
  input: ShellCollaborationClassificationInput
): CollaborationOperationInput[] {
  const operations: CollaborationOperationInput[] = []

  for (const segment of splitShellSegments(input.command)) {
    const tokens = tokenize(segment)
    const operation =
      classifyGitSegment(segment, tokens, input) ??
      classifyFilesystemSegment(segment, tokens, input)

    if (operation) operations.push(operation)
  }

  return operations
}

export { classifyShellCollaborationOperations }
