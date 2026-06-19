import {
  WorkspaceKernelToolNames,
  WorkspaceMutationToolNames,
} from '@velaros/core/constants/workspaceToolNames'
import { isShellCommandReadOnly } from '@velaros/core/utils/CommandExecutionPolicy'

export type KernelPermissionDecision = 'allow' | 'ask' | 'deny'

export interface KernelPermissionPolicyOptions {
  fallback?: KernelPermissionDecision
  allow?: readonly string[]
  ask?: readonly string[]
  deny?: readonly string[]
}

export interface KernelPermissionDecisionInput {
  toolName: string
  args?: LooseOptional<Record<string, unknown>>
  readOnly?: boolean
}

export interface KernelPermissionDecisionResult {
  decision: KernelPermissionDecision
  matchedRule?: string
}

interface KernelPermissionRule {
  raw: string
  toolName: string
  toolNameRegex?: RegExp
  subjectRegex?: RegExp
  shellCommandPrefix?: string
}

const SubjectArgKeys = [
  'command',
  'path',
  'paths',
  'file_path',
  'source_path',
  'destination_path',
  'pattern',
]

const EditSubjectArgKeys = new Set([
  'path',
  'paths',
  'file_path',
  'source_path',
  'destination_path',
  'sourcePath',
  'destinationPath',
  'from',
  'to',
  'oldPath',
  'newPath',
])

const AbstractEditToolName = 'Edit'
const AbstractShellToolName = 'Bash'

const ShellCommandToolNames = new Set<string>([
  'bash',
  'run_command',
  WorkspaceKernelToolNames.runCommand,
])

const FileMutationToolNames = new Set<string>([
  WorkspaceKernelToolNames.prepareEdit,
  ...WorkspaceMutationToolNames,
  'search_replace_in_files',
  'rename_symbol',
  'move_file',
  'write_file',
  'edit_file',
  'multi_edit',
  'notebook_edit',
  'delete_range',
  'delete_symbol',
])

function parseRule(raw: string): KernelPermissionRule {
  const trimmed = raw.trim()
  const match = /^([^()]+)(?:\((.*)\))?$/.exec(trimmed)
  if (!match) {
    throw new Error(`Invalid kernel permission rule: ${raw}`)
  }

  const toolName = match[1]?.trim()
  if (!toolName) {
    throw new Error(`Invalid kernel permission rule: ${raw}`)
  }

  const subjectPattern = match[2]?.trim()
  const shellCommandPrefix = resolveShellCommandPrefixRule(toolName, subjectPattern)
  return {
    raw: trimmed,
    toolName,
    toolNameRegex: hasGlobSyntax(toolName) ? globToRegExp(toolName) : undefined,
    shellCommandPrefix,
    subjectRegex: subjectPattern && !shellCommandPrefix
      ? globToRegExp(subjectPattern)
      : undefined,
  }
}

function resolveShellCommandPrefixRule(
  toolName: string,
  subjectPattern: LooseOptional<string>
): string | undefined {
  if (!subjectPattern?.endsWith(':*')) return undefined
  if (toolName !== AbstractShellToolName && !ShellCommandToolNames.has(toolName)) return undefined

  const prefix = subjectPattern.slice(0, -2).trim()
  return prefix.isBlank ? undefined : prefix
}

function hasGlobSyntax(value: string): boolean {
  return value.includes('*') || value.includes('?')
}

function globToRegExp(pattern: string): RegExp {
  let source = ''
  for (const char of pattern) {
    if (char === '*') {
      source += '.*'
      continue
    }
    if (char === '?') {
      source += '.'
      continue
    }
    source += char.replace(/[|\\{}()[\]^$+?.]/g, '\\$&')
  }
  return new RegExp(`^${source}$`)
}

function extractSubjects(args?: LooseOptional<Record<string, unknown>>): string[] {
  if (!args) return ['']

  const subjects: string[] = []
  for (const key of SubjectArgKeys) {
    appendSubjectValue(subjects, args[key])
  }
  collectEditSubjects(args.operations, subjects)
  collectEditSubjects(args.edits, subjects)
  collectEditSubjects(args.operation, subjects)

  return subjects.isEmpty ? [''] : subjects
}

function appendSubjectValue(subjects: string[], value: unknown): void {
  if (isString(value) && !value.trim().isBlank) {
    appendSubject(subjects, value.trim())
    return
  }
  if (!isArray(value)) return
  for (const item of value) {
    if (isString(item) && !item.trim().isBlank) {
      appendSubject(subjects, item.trim())
    }
  }
}

function appendSubject(subjects: string[], subject: string): void {
  if (!subjects.includes(subject)) {
    subjects.push(subject)
  }
}

function collectEditSubjects(value: unknown, subjects: string[], depth = 0): void {
  if (depth > 8) return
  if (isArray(value)) {
    for (const item of value) {
      collectEditSubjects(item, subjects, depth + 1)
    }
    return
  }
  if (!isPlainObject(value)) return

  for (const [key, child] of Object.entries(value)) {
    if (EditSubjectArgKeys.has(key)) {
      appendSubjectValue(subjects, child)
    }
    if (isArray(child) || isPlainObject(child)) {
      collectEditSubjects(child, subjects, depth + 1)
    }
  }
}

function isReadOnlyShellCommandInput(input: KernelPermissionDecisionInput): boolean {
  if (!ShellCommandToolNames.has(input.toolName)) return false
  const command = input.args?.command
  return isString(command) && isShellCommandReadOnly(command)
}

function ruleMatchesSubject(rule: KernelPermissionRule, subject: string): boolean {
  if (rule.shellCommandPrefix) {
    return shellCommandPrefixMatches(rule.shellCommandPrefix, subject)
  }
  if (!rule.subjectRegex) return true
  return rule.subjectRegex.test(subject)
}

function shellCommandPrefixMatches(prefix: string, command: string): boolean {
  const trimmed = command.trim()
  if (trimmed === prefix) return true
  if (!trimmed.startsWith(prefix)) return false

  const tail = trimmed.slice(prefix.length)
  if (tail.isBlank) return true
  if (!/^[\s:]/.test(tail)) return false

  return !hasShellControlOperator(tail)
}

function hasShellControlOperator(value: string): boolean {
  return /(\r|\n|&&|\|\||\$\(|[`;&|<>#])/.test(value)
}

function ruleMatchesTool(rule: KernelPermissionRule, toolName: string): boolean {
  if (rule.toolName === toolName) return true
  if (rule.toolName === AbstractShellToolName) return ShellCommandToolNames.has(toolName)
  if (rule.toolName === AbstractEditToolName) return FileMutationToolNames.has(toolName)
  return !!rule.toolNameRegex?.test(toolName)
}

function normalizeSessionGrantToolName(toolName: string): string {
  if (toolName === AbstractShellToolName || ShellCommandToolNames.has(toolName)) {
    return AbstractShellToolName
  }
  if (toolName === AbstractEditToolName || FileMutationToolNames.has(toolName)) {
    return AbstractEditToolName
  }
  return toolName
}

class KernelPermissionPolicy {
  private readonly fallback: KernelPermissionDecision
  private readonly allowRules: KernelPermissionRule[]
  private readonly askRules: KernelPermissionRule[]
  private readonly denyRules: KernelPermissionRule[]
  private readonly sessionGrants: KernelPermissionRule[] = []

  constructor(options: KernelPermissionPolicyOptions = {}) {
    this.fallback = options.fallback ?? 'ask'
    this.allowRules = (options.allow ?? []).map(parseRule)
    this.askRules = (options.ask ?? []).map(parseRule)
    this.denyRules = (options.deny ?? []).map(parseRule)
  }

  public grantSession(toolName: string, subjectPattern = '*'): void {
    this.sessionGrants.push(parseRule(`${normalizeSessionGrantToolName(toolName)}(${subjectPattern})`))
  }

  public decide(input: KernelPermissionDecisionInput): KernelPermissionDecisionResult {
    const subjects = extractSubjects(input.args)

    const denied = this.findAnyMatch(this.denyRules, input.toolName, subjects)
    if (denied) return { decision: 'deny', matchedRule: denied.raw }

    const asked = this.findAnyMatch(this.askRules, input.toolName, subjects)
    if (asked) return { decision: 'ask', matchedRule: asked.raw }

    const allowed = this.findAllSubjectsMatch(this.allowRules, input.toolName, subjects)
    if (allowed) return { decision: 'allow', matchedRule: allowed.raw }

    const sessionGrant = this.findAllSubjectsMatch(this.sessionGrants, input.toolName, subjects)
    if (sessionGrant) return { decision: 'allow', matchedRule: sessionGrant.raw }

    if (input.readOnly || isReadOnlyShellCommandInput(input)) return { decision: 'allow' }

    return { decision: this.fallback }
  }

  private findAnyMatch(
    rules: readonly KernelPermissionRule[],
    toolName: string,
    subjects: readonly string[]
  ): Nullable<KernelPermissionRule> {
    return toNullable(
      rules.find(
        (rule) =>
          ruleMatchesTool(rule, toolName) &&
          subjects.some((subject) => ruleMatchesSubject(rule, subject))
      )
    )
  }

  private findAllSubjectsMatch(
    rules: readonly KernelPermissionRule[],
    toolName: string,
    subjects: readonly string[]
  ): Nullable<KernelPermissionRule> {
    const matchingRules = rules.filter((rule) => ruleMatchesTool(rule, toolName))
    if (matchingRules.isEmpty) return null

    const coveringRules = subjects.map((subject) =>
      matchingRules.find((rule) => ruleMatchesSubject(rule, subject))
    )
    if (coveringRules.some((rule) => !rule)) return null

    return coveringRules[0]!
  }
}

export { KernelPermissionPolicy }
