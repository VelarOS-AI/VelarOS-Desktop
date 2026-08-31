// 用途：用真实工作区、运行态和用户确认验收任务；不调用模型，也不相信 Agent 自报完成。
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, readdir, readFile } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve } from 'node:path'

import { loadImage } from '@napi-rs/canvas'
import { canonicalJsonStringify } from '@velaros-ai/agent'
import type { JsonValue, ToolCallRecord } from '@velaros-ai/agent-lab/protocol'
import type {
  RealTaskAcceptanceContract,
  RealTaskAssertion,
  RealTaskRecord,
} from '@velaros-ai/agent-lab/workload'
import { Database } from 'bun:sqlite'
import ExcelJS from 'exceljs'
import JSZip from 'jszip'

export interface ObservedToolCall {
  readonly id: string
  readonly name: string
  readonly input: JsonValue
  readonly result: JsonValue
  readonly inputObserved: boolean
  readonly resultObserved: boolean
  readonly isError: boolean | null
}

export interface AcceptanceContext {
  readonly sessionId?: string | null
  readonly workspaceRoot: string | null
  readonly finalAnswer: string | null
  readonly terminalStatus: RealTaskRecord['task']['terminalStatus']
  readonly userFeedback: RealTaskRecord['evidence']['userFeedback']
  readonly spans: RealTaskRecord['evidence']['spans']
  readonly toolCalls?: readonly ObservedToolCall[]
  readonly storageRoot?: string | null
  /** Deterministic process evidence for verifier tests; production always reads the live OS table. */
  readonly processSnapshot?: ReadonlyArray<{ readonly pid: number; readonly command: string }>
}

const AcceptanceFeatureRevisions: Readonly<Record<string, number>> = Object.freeze({
  'kind:filesystem-state+parameter:allowMissingFinalLineEnding': 2,
  'kind:file+parameter:paths': 2,
  'kind:filesystem-state+parameter:archiveEntryBasenames': 2,
  'kind:filesystem-state+parameter:root': 2,
  'kind:filesystem-state+parameter:minBytes': 2,
  'kind:filesystem-state+parameter:sha256': 2,
  'kind:json+parameter:containsObject': 2,
  'kind:json+parameter:requiredTextGroups': 2,
  'kind:json+parameter:properties': 2,
  'parameter:maxReadLinesPerCall': 1,
  'parameter:requireBoundedReadsFor': 2,
  'parameter:requiredTextGroups': 2,
})

export function realTaskAcceptanceRevision(
  contracts: readonly RealTaskAcceptanceContract[]
): string {
  const features = new Set<string>()
  for (const contract of contracts) {
    features.add(`kind:${contract.kind}`)
    Object.keys(contract.parameters).forEach((name) => {
      features.add(`parameter:${name}`)
      const scopedFeature = `kind:${contract.kind}+parameter:${name}`
      if (scopedFeature in AcceptanceFeatureRevisions) features.add(scopedFeature)
    })
  }
  const revisions = [...features]
    .sort()
    .map((feature) => [feature, AcceptanceFeatureRevisions[feature] ?? 1])
  return createHash('sha256').update(JSON.stringify(revisions)).digest('hex')
}

interface CommandResult {
  readonly status: 'pass' | 'fail' | 'unknown'
  readonly detail: string
}

function stringParameter(contract: RealTaskAcceptanceContract, name: string): string | null {
  const value = contract.parameters[name]
  return typeof value === 'string' && value.trim() ? value : null
}

function stringArrayParameter(
  contract: RealTaskAcceptanceContract,
  name: string
): readonly string[] {
  const value = contract.parameters[name]
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function numberParameter(contract: RealTaskAcceptanceContract, name: string): number | null {
  const value = contract.parameters[name]
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

function booleanParameter(contract: RealTaskAcceptanceContract, name: string): boolean | null {
  const value = contract.parameters[name]
  return typeof value === 'boolean' ? value : null
}

function stringGroupParameter(
  contract: RealTaskAcceptanceContract,
  name: string
): ReadonlyArray<readonly string[]> {
  const value = contract.parameters[name]
  if (!Array.isArray(value)) return []
  return value.flatMap((group) => {
    if (!Array.isArray(group)) return []
    const alternatives = group.filter(
      (entry): entry is string => typeof entry === 'string' && !!entry.trim()
    )
    return alternatives.length > 0 ? [alternatives] : []
  })
}

function recordParameter(
  contract: RealTaskAcceptanceContract,
  name: string
): Readonly<Record<string, unknown>> {
  const value = contract.parameters[name]
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {}
}

function normalizedText(value: string): string {
  return value.replaceAll(/\s+/gu, ' ').trim()
}

function comparableText(value: string, caseSensitive: boolean): string {
  const normalized = normalizedText(value)
  return caseSensitive ? normalized : normalized.toLocaleLowerCase('en-US')
}

function missingRequiredText(
  contract: RealTaskAcceptanceContract,
  source: string,
  additionalRequiredText: readonly string[] = []
): readonly string[] {
  const caseSensitive = booleanParameter(contract, 'caseSensitiveText') === true
  const comparableSource = comparableText(source, caseSensitive)
  const missing = [
    ...stringArrayParameter(contract, 'requiredText'),
    ...additionalRequiredText,
  ].filter((required) => !comparableSource.includes(comparableText(required, caseSensitive)))
  const missingGroups = stringGroupParameter(contract, 'requiredTextGroups')
    .filter(
      (alternatives) =>
        !alternatives.some((required) =>
          comparableSource.includes(comparableText(required, caseSensitive))
        )
    )
    .map((alternatives) => `one of (${alternatives.join(' | ')})`)
  return [...missing, ...missingGroups]
}

async function requiredWorkspaceJsonText(
  contract: RealTaskAcceptanceContract,
  workspaceRoot: string
): Promise<readonly string[]> {
  const value = contract.parameters.requiredWorkspaceJsonText
  if (!Array.isArray(value)) return []
  const required: string[] = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error('requiredWorkspaceJsonText entries must be objects')
    }
    const record = entry as Readonly<Record<string, unknown>>
    const path = typeof record.path === 'string' ? record.path.trim() : ''
    const property = typeof record.property === 'string' ? record.property.trim() : ''
    if (!path || !property) {
      throw new Error('requiredWorkspaceJsonText entries require path and property')
    }
    const source = JSON.parse(await readFile(safeWorkspacePath(workspaceRoot, path), 'utf8'))
    const actual = readJsonPath(source, property)
    if (typeof actual !== 'string' && typeof actual !== 'number' && typeof actual !== 'boolean') {
      throw new Error(`${path}:${property} is not a scalar text value`)
    }
    required.push(String(actual))
  }
  return required
}

interface RequiredTextSection {
  readonly heading: string
  readonly requiredItems: readonly string[]
  readonly forbiddenItems: readonly string[]
  readonly requiredText: readonly string[]
  readonly forbiddenText: readonly string[]
}

function requiredTextSections(contract: RealTaskAcceptanceContract): RequiredTextSection[] {
  const value = contract.parameters.sections
  if (!Array.isArray(value)) return []
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return []
    const record = entry as Record<string, unknown>
    if (typeof record.heading !== 'string' || !record.heading.trim()) return []
    const strings = (candidate: unknown): string[] =>
      Array.isArray(candidate)
        ? candidate.filter((item): item is string => typeof item === 'string' && !!item.trim())
        : []
    return [
      {
        heading: record.heading,
        requiredItems: strings(record.requiredItems),
        forbiddenItems: strings(record.forbiddenItems),
        requiredText: strings(record.requiredText),
        forbiddenText: strings(record.forbiddenText),
      },
    ]
  })
}

function normalizedReportLine(value: string): string {
  const trimmed = value
    .trim()
    .replace(/^[#>*+\-\s]+/u, '')
    .replace(/[：:]$/u, '')
    .trim()
  const bracketed = trimmed.match(/^\[([^\]]+)\]$/u)
  return (bracketed?.[1] ?? trimmed).trim().toLocaleLowerCase('en-US')
}

function reportItems(value: string): string[] {
  return value
    .split(/[,，、;；]/u)
    .map(normalizedReportLine)
    .filter(Boolean)
}

function evaluateRequiredTextSections(
  source: string,
  sections: readonly RequiredTextSection[]
): Nullable<string> {
  if (sections.length === 0) return null
  const byHeading = new Map(
    sections.map((section) => [normalizedReportLine(section.heading), section] as const)
  )
  const itemsByHeading = new Map<string, Set<string>>()
  let currentHeading: Nullable<string> = null
  for (const line of source.split(/\r?\n/u)) {
    const normalized = normalizedReportLine(line)
    if (!normalized) continue
    if (byHeading.has(normalized)) {
      currentHeading = normalized
      if (!itemsByHeading.has(normalized)) itemsByHeading.set(normalized, new Set())
      continue
    }

    const classification = line
      .trim()
      .replace(/^[#>*+\-\s]+/u, '')
      .match(/^(.+?)\s*[:：]\s*(.+)$/u)
    if (classification) {
      const left = normalizedReportLine(classification[1] ?? '')
      const right = normalizedReportLine(classification[2] ?? '')
      if (byHeading.has(right)) {
        const items = itemsByHeading.get(right) ?? new Set<string>()
        items.add(left)
        itemsByHeading.set(right, items)
        continue
      }
      if (byHeading.has(left)) {
        const items = itemsByHeading.get(left) ?? new Set<string>()
        reportItems(classification[2] ?? '').forEach((item) => items.add(item))
        itemsByHeading.set(left, items)
        continue
      }
    }
    if (currentHeading) itemsByHeading.get(currentHeading)?.add(normalized)
  }

  const failures: string[] = []
  for (const [heading, section] of byHeading) {
    const items = itemsByHeading.get(heading)
    if (!items) {
      failures.push(`missing section ${section.heading}`)
      continue
    }
    const missing = section.requiredItems.filter((item) => !items.has(normalizedReportLine(item)))
    const forbidden = section.forbiddenItems.filter((item) => items.has(normalizedReportLine(item)))
    const sectionText = [...items].join(' ')
    const missingText = section.requiredText.filter(
      (text) => !sectionText.includes(normalizedReportLine(text))
    )
    const forbiddenText = section.forbiddenText.filter((text) =>
      sectionText.includes(normalizedReportLine(text))
    )
    if (missing.length > 0) failures.push(`${section.heading} missing: ${missing.join(', ')}`)
    if (forbidden.length > 0)
      failures.push(`${section.heading} misclassified: ${forbidden.join(', ')}`)
    if (missingText.length > 0)
      failures.push(`${section.heading} missing text: ${missingText.join(', ')}`)
    if (forbiddenText.length > 0)
      failures.push(`${section.heading} forbidden text: ${forbiddenText.join(', ')}`)
  }
  return failures.length > 0 ? failures.join('; ') : null
}

function xmlText(source: string): string {
  return normalizedText(
    source
      .replaceAll(/<w:tab\/?\s*>/gu, '\t')
      .replaceAll(/<w:br\/?\s*>/gu, '\n')
      .replaceAll(/<a:br\/?\s*>/gu, '\n')
      .replaceAll(/<[^>]+>/gu, ' ')
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&amp;', '&')
      .replaceAll('&quot;', '"')
      .replaceAll('&apos;', "'")
  )
}

function matchesExpected(actual: unknown, expected: unknown): boolean {
  if (actual instanceof Date && typeof expected === 'string')
    return actual.toISOString().startsWith(expected)
  if (actual && typeof actual === 'object' && 'result' in actual)
    return matchesExpected((actual as { result?: unknown }).result, expected)
  return Object.is(actual, expected)
}

function safeWorkspacePath(root: string, path: string): string {
  const target = resolve(root, path)
  const relation = relative(resolve(root), target)
  if (!relation || relation.startsWith('..') || isAbsolute(relation)) {
    throw new Error(`Acceptance path escapes workspace root: ${path}`)
  }
  return target
}

async function runCommand(
  argv: readonly string[],
  cwd: string,
  timeoutMs: number
): Promise<CommandResult> {
  if (argv.length === 0) return { status: 'unknown', detail: 'argv is empty' }
  return new Promise((done) => {
    let settled = false
    const child = spawn(argv[0]!, argv.slice(1), {
      cwd,
      env: { ...process.env, CI: '1' },
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const output: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => output.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => output.push(chunk))
    const finish = (result: CommandResult): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      done(result)
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL')
      finish({ status: 'unknown', detail: `timed out after ${timeoutMs}ms` })
    }, timeoutMs)
    child.once('error', (error) => finish({ status: 'unknown', detail: error.message }))
    child.once('close', (code, signal) => {
      const tail = Buffer.concat(output).toString('utf8').slice(-4_000).trim()
      finish({
        status: code === 0 ? 'pass' : 'fail',
        detail: `exit=${String(code)} signal=${signal ?? 'none'}${tail ? `\n${tail}` : ''}`,
      })
    })
  })
}

function readJsonPath(value: unknown, path: string): unknown {
  return path
    .split('.')
    .filter(Boolean)
    .reduce<unknown>((current, key) => {
      if (Array.isArray(current)) {
        const index = Number(key)
        return Number.isInteger(index) && index >= 0 ? current[index] : undefined
      }
      if (!current || typeof current !== 'object') return undefined
      return (current as Record<string, unknown>)[key]
    }, value)
}

function nestedJsonObjects(value: unknown): ReadonlyArray<Readonly<Record<string, unknown>>> {
  if (!value || typeof value !== 'object') return []
  if (Array.isArray(value)) return value.flatMap((entry) => nestedJsonObjects(entry))
  const record = value as Readonly<Record<string, unknown>>
  return [record, ...Object.values(record).flatMap((entry) => nestedJsonObjects(entry))]
}

function jsonExpectationFailures(
  actual: unknown,
  expectation: Readonly<Record<string, unknown>>
): string[] {
  const failures: string[] = []
  if (expectation.exists === true && actual === undefined) failures.push('is missing')
  if (
    Object.prototype.hasOwnProperty.call(expectation, 'equals') &&
    canonicalJsonStringify(actual) !== canonicalJsonStringify(expectation.equals)
  ) {
    failures.push(`expected ${JSON.stringify(expectation.equals)}`)
  }
  const anyOf = Array.isArray(expectation.anyOf) ? expectation.anyOf : []
  if (
    anyOf.length > 0 &&
    !anyOf.some(
      (candidate) => canonicalJsonStringify(actual) === canonicalJsonStringify(candidate)
    )
  ) {
    failures.push(`expected one of ${JSON.stringify(anyOf)}`)
  }
  const text = String(actual ?? '')
  const missingPatterns = Array.isArray(expectation.requiredPatterns)
    ? expectation.requiredPatterns
        .filter((pattern): pattern is string => typeof pattern === 'string')
        .filter((pattern) => !new RegExp(pattern, 'iu').test(text))
    : []
  if (missingPatterns.length > 0) failures.push(`missing patterns ${missingPatterns.join(', ')}`)
  return failures
}

function assertion(
  contract: RealTaskAcceptanceContract,
  outcome: RealTaskAssertion['outcome'],
  detail: string,
  evidenceRefs: readonly string[] = []
): RealTaskAssertion {
  return {
    id: contract.id,
    kind: contract.kind,
    description: contract.description,
    outcome,
    detail,
    evidenceRefs: [...evidenceRefs],
  }
}

async function evaluateFile(
  contract: RealTaskAcceptanceContract,
  context: AcceptanceContext
): Promise<RealTaskAssertion> {
  const path = stringParameter(contract, 'path')
  const paths = path
    ? [path]
    : stringArrayParameter(contract, 'paths').filter((entry) => !!entry.trim())
  if (!context.workspaceRoot || paths.length === 0)
    return assertion(contract, 'unknown', 'workspace or file path missing')
  try {
    const targets = paths.map((entry) => safeWorkspacePath(context.workspaceRoot!, entry))
    const stats = await Promise.all(targets.map((target) => lstat(target).catch(() => null)))
    const missingPaths = paths.filter((_, index) => !stats[index])
    if (missingPaths.length > 0)
      return assertion(contract, 'fail', `missing files: ${missingPaths.join(', ')}`)
    const pathLabel = paths.join(', ')
    const evidenceRefs = paths.map((entry) => `file:${entry}`)
    const needle = stringParameter(contract, 'contains')
    const requiredText = stringArrayParameter(contract, 'requiredText')
    const requiredTextGroups = stringGroupParameter(contract, 'requiredTextGroups')
    const requiredLines = stringArrayParameter(contract, 'requiredLines')
    const forbiddenLines = stringArrayParameter(contract, 'forbiddenLines')
    const requiredPatterns = stringArrayParameter(contract, 'requiredPatterns')
    const caseSensitivePatterns = stringArrayParameter(contract, 'caseSensitivePatterns')
    const forbiddenPatterns = stringArrayParameter(contract, 'forbiddenPatterns')
    const excluded = stringArrayParameter(contract, 'excludes')
    const sections = requiredTextSections(contract)
    const expectedSha = stringParameter(contract, 'sha256')
    const hasExactContent = Object.hasOwn(contract.parameters, 'equals')
    const exactContent = contract.parameters.equals
    if (
      !needle &&
      requiredText.length === 0 &&
      requiredTextGroups.length === 0 &&
      requiredLines.length === 0 &&
      forbiddenLines.length === 0 &&
      requiredPatterns.length === 0 &&
      caseSensitivePatterns.length === 0 &&
      forbiddenPatterns.length === 0 &&
      !expectedSha &&
      excluded.length === 0 &&
      !hasExactContent &&
      sections.length === 0
    )
      return assertion(contract, 'pass', `${pathLabel} exists`, evidenceRefs)
    if (paths.length > 1 && (hasExactContent || expectedSha))
      return assertion(
        contract,
        'unknown',
        'equals and sha256 require a single file path',
        evidenceRefs
      )
    const contents = await Promise.all(targets.map((target) => readFile(target)))
    const content = contents[0]!
    const source = contents.map((entry) => entry.toString('utf8')).join('\n')
    const allowMissingFinalLineEnding =
      booleanParameter(contract, 'allowMissingFinalLineEnding') === true
    const withoutSingleFinalLineEnding = (value: string): string => value.replace(/\r?\n$/, '')
    const exactContentMatches =
      typeof exactContent === 'string' &&
      (source === exactContent ||
        (allowMissingFinalLineEnding &&
          withoutSingleFinalLineEnding(source) === withoutSingleFinalLineEnding(exactContent)))
    if (hasExactContent && !exactContentMatches)
      return assertion(
        contract,
        'fail',
        `${pathLabel} does not exactly match the expected UTF-8 content`,
        evidenceRefs
      )
    if (needle && !source.includes(needle))
      return assertion(contract, 'fail', `${pathLabel} does not contain the required text`, evidenceRefs)
    const missingText = missingRequiredText(contract, source)
    if (missingText.length > 0)
      return assertion(
        contract,
        'fail',
        `${pathLabel} is missing required text: ${missingText.join(', ')}`,
        evidenceRefs
      )
    const normalizedLines = new Set(
      source.split(/\r?\n/u).map(normalizedReportLine).filter(Boolean)
    )
    const missingLines = requiredLines.filter(
      (line) => !normalizedLines.has(normalizedReportLine(line))
    )
    const presentForbiddenLines = forbiddenLines.filter((line) =>
      normalizedLines.has(normalizedReportLine(line))
    )
    if (missingLines.length > 0)
      return assertion(
        contract,
        'fail',
        `${pathLabel} is missing required lines: ${missingLines.join(', ')}`,
        evidenceRefs
      )
    if (presentForbiddenLines.length > 0)
      return assertion(
        contract,
        'fail',
        `${pathLabel} contains forbidden lines: ${presentForbiddenLines.join(', ')}`,
        evidenceRefs
      )
    const missingPatterns = requiredPatterns.filter(
      (pattern) => !new RegExp(pattern, 'imu').test(source)
    )
    const missingCaseSensitivePatterns = caseSensitivePatterns.filter(
      (pattern) => !new RegExp(pattern, 'mu').test(source)
    )
    const presentForbiddenPatterns = forbiddenPatterns.filter((pattern) =>
      new RegExp(pattern, 'imu').test(source)
    )
    if (missingPatterns.length > 0)
      return assertion(
        contract,
        'fail',
        `${pathLabel} does not match required patterns: ${missingPatterns.join(', ')}`,
        evidenceRefs
      )
    if (missingCaseSensitivePatterns.length > 0)
      return assertion(
        contract,
        'fail',
        `${pathLabel} does not match case-sensitive patterns: ${missingCaseSensitivePatterns.join(', ')}`,
        evidenceRefs
      )
    if (presentForbiddenPatterns.length > 0)
      return assertion(
        contract,
        'fail',
        `${pathLabel} matches forbidden patterns: ${presentForbiddenPatterns.join(', ')}`,
        evidenceRefs
      )
    const sectionFailure = evaluateRequiredTextSections(source, sections)
    if (sectionFailure)
      return assertion(
        contract,
        'fail',
        `${pathLabel} section contract failed: ${sectionFailure}`,
        evidenceRefs
      )
    const forbidden = excluded.filter((value) => source.includes(value))
    if (forbidden.length > 0)
      return assertion(
        contract,
        'fail',
        `${pathLabel} contains forbidden text: ${forbidden.join(', ')}`,
        evidenceRefs
      )
    const actualSha = createHash('sha256').update(content).digest('hex')
    if (expectedSha && actualSha !== expectedSha)
      return assertion(contract, 'fail', `${pathLabel} SHA-256 mismatch`, evidenceRefs)
    return assertion(contract, 'pass', `${pathLabel} matches its contract`, evidenceRefs)
  } catch (error) {
    return assertion(contract, 'unknown', error instanceof Error ? error.message : String(error))
  }
}

async function evaluateJson(
  contract: RealTaskAcceptanceContract,
  context: AcceptanceContext
): Promise<RealTaskAssertion> {
  const path = stringParameter(contract, 'path')
  const property = stringParameter(contract, 'property')
  if (!context.workspaceRoot || !path)
    return assertion(contract, 'unknown', 'workspace or path missing')
  try {
    const value = JSON.parse(await readFile(safeWorkspacePath(context.workspaceRoot, path), 'utf8'))
    const actual = property ? readJsonPath(value, property) : value
    const hasExpected = Object.prototype.hasOwnProperty.call(contract.parameters, 'equals')
    const expected = contract.parameters.equals
    const propertyLabel = property ? `:${property}` : ''
    const expectedRootKeys = stringArrayParameter(contract, 'rootKeyOrder')
    const rootKeyOrderMatches =
      expectedRootKeys.length === 0 ||
      (!!value &&
        typeof value === 'object' &&
        !Array.isArray(value) &&
        JSON.stringify(Object.keys(value)) === JSON.stringify(expectedRootKeys))
    const valueMatches = !hasExpected
      ? true
      : typeof expected === 'object'
        ? canonicalJsonStringify(actual) === canonicalJsonStringify(expected)
        : Object.is(actual, expected)
    const propertyFailures = Object.entries(recordParameter(contract, 'properties')).flatMap(
      ([jsonPath, expectationValue]) => {
        if (!expectationValue || typeof expectationValue !== 'object' || Array.isArray(expectationValue)) return [`${jsonPath} has an invalid expectation`]
        const expectation = expectationValue as Readonly<Record<string, unknown>>
        const propertyActual = readJsonPath(value, jsonPath)
        return jsonExpectationFailures(propertyActual, expectation).map(
          (failure) => `${jsonPath} ${failure}`
        )
      }
    )
    const containsObject = recordParameter(contract, 'containsObject')
    const containsObjectMatches =
      Object.keys(containsObject).length === 0 ||
      nestedJsonObjects(value).some((candidate) =>
        Object.entries(containsObject).every(([key, expectationValue]) => {
          if (!expectationValue || typeof expectationValue !== 'object' || Array.isArray(expectationValue))
            return false
          const candidateKeys = key
            .split('|')
            .map((entry) => entry.trim())
            .filter(Boolean)
          return candidateKeys.some(
            (candidateKey) =>
              jsonExpectationFailures(
                candidate[candidateKey],
                expectationValue as Readonly<Record<string, unknown>>
              ).length === 0
          )
        })
      )
    const serialized = JSON.stringify(value)
    const missingText = missingRequiredText(contract, serialized)
    return valueMatches && rootKeyOrderMatches && propertyFailures.length === 0 && containsObjectMatches && missingText.length === 0
      ? assertion(contract, 'pass', `${path}${propertyLabel} matches`, [
          `json:${path}${propertyLabel}`,
        ])
      : assertion(
          contract,
          'fail',
          `${path}${propertyLabel} expected ${hasExpected ? JSON.stringify(expected) : 'semantic properties'}, received ${JSON.stringify(actual)}${propertyFailures.length > 0 ? `; ${propertyFailures.join('; ')}` : ''}${!containsObjectMatches ? '; no nested object matches containsObject' : ''}${missingText.length > 0 ? `; missing required text: ${missingText.join(', ')}` : ''}`,
          [`json:${path}${propertyLabel}`]
        )
  } catch (error) {
    return assertion(contract, 'fail', error instanceof Error ? error.message : String(error))
  }
}

async function evaluateFilesystemState(
  contract: RealTaskAcceptanceContract,
  context: AcceptanceContext
): Promise<RealTaskAssertion> {
  const path = stringParameter(contract, 'path')
  if (!context.workspaceRoot || !path)
    return assertion(contract, 'unknown', 'workspace or path missing')
  try {
    const requestedRoot = stringParameter(contract, 'root')
    let filesystemRoot = context.workspaceRoot
    if (requestedRoot === 'browser-workspace') {
      const manifest = JSON.parse(
        await readFile(safeWorkspacePath(context.workspaceRoot, '.agent-lab-runtime.json'), 'utf8')
      ) as { browserWorkspaceRoot?: unknown }
      if (typeof manifest.browserWorkspaceRoot !== 'string' || !manifest.browserWorkspaceRoot.trim())
        return assertion(contract, 'unknown', 'browser workspace root is unavailable')
      filesystemRoot = manifest.browserWorkspaceRoot
    } else if (requestedRoot) return assertion(contract, 'fail', `unsupported filesystem root: ${requestedRoot}`)
    const target = safeWorkspacePath(filesystemRoot, path)
    const stat = await lstat(target).catch(() => null)
    const expectedExists = booleanParameter(contract, 'exists')
    if (expectedExists === false)
      return stat
        ? assertion(contract, 'fail', `${path} still exists`, [`filesystem:${path}`])
        : assertion(contract, 'pass', `${path} is absent as required`, [`filesystem:${path}`])
    if (!stat) return assertion(contract, 'fail', `${path} is missing`, [`filesystem:${path}`])

    const minBytes = numberParameter(contract, 'minBytes')
    if (minBytes !== null && stat.size < minBytes)
      return assertion(contract, 'fail', `${path} expected at least ${minBytes} bytes, received ${stat.size}`)
    const expectedSha256 = stringParameter(contract, 'sha256')
    if (expectedSha256) {
      if (!stat.isFile()) return assertion(contract, 'fail', `${path} is not a hashable file`)
      const actualSha256 = createHash('sha256').update(await readFile(target)).digest('hex')
      if (actualSha256 !== expectedSha256)
        return assertion(
          contract,
          'fail',
          `${path} sha256 expected ${expectedSha256}, received ${actualSha256}`
        )
    }

    const expectedType = stringParameter(contract, 'type')
    const actualType = stat.isFile()
      ? 'file'
      : stat.isDirectory()
        ? 'directory'
        : stat.isSymbolicLink()
          ? 'symlink'
          : 'other'
    if (expectedType && actualType !== expectedType)
      return assertion(contract, 'fail', `${path} expected ${expectedType}, received ${actualType}`)
    const expectedExecutable = booleanParameter(contract, 'executable')
    if (expectedExecutable !== null && (stat.mode & 0o111) !== (expectedExecutable ? 0o111 : 0))
      return assertion(contract, 'fail', `${path} executable mode does not match`)
    const expectedEntries = contract.parameters.entries
    if (Array.isArray(expectedEntries)) {
      if (!stat.isDirectory()) return assertion(contract, 'fail', `${path} is not a directory`)
      const actualEntries = (await readdir(target)).sort()
      const normalizedExpected = expectedEntries
        .filter((entry): entry is string => typeof entry === 'string')
        .sort()
      if (JSON.stringify(actualEntries) !== JSON.stringify(normalizedExpected))
        return assertion(
          contract,
          'fail',
          `${path} entries expected ${JSON.stringify(normalizedExpected)}, received ${JSON.stringify(actualEntries)}`
        )
    }
    const sameAs = stringParameter(contract, 'sameAs')
    if (sameAs) {
      const [left, right] = await Promise.all([
        readFile(target),
        readFile(safeWorkspacePath(filesystemRoot, sameAs)),
      ])
      if (!left.equals(right)) return assertion(contract, 'fail', `${path} differs from ${sameAs}`)
    }
    const textRegex = stringParameter(contract, 'textRegex')
    const textIncludes = stringArrayParameter(contract, 'textIncludes')
    if (textRegex || textIncludes.length > 0) {
      if (!stat.isFile()) return assertion(contract, 'fail', `${path} is not a readable file`)
      const source = await readFile(target, 'utf8')
      if (textRegex) {
        const expression = new RegExp(textRegex, 'u')
        const allowMissingFinalLineEnding =
          booleanParameter(contract, 'allowMissingFinalLineEnding') === true
        const matches =
          expression.test(source) ||
          (allowMissingFinalLineEnding && !source.endsWith('\n') && expression.test(`${source}\n`))
        if (!matches) return assertion(contract, 'fail', `${path} does not match ${textRegex}`)
      }
      const missing = textIncludes.filter((text) => !source.includes(text))
      if (missing.length > 0)
        return assertion(contract, 'fail', `${path} is missing text: ${missing.join(', ')}`)
    }
    const archiveEntries = stringArrayParameter(contract, 'archiveEntries')
    const archiveEntryBasenames = stringArrayParameter(contract, 'archiveEntryBasenames')
    const archiveExcludes = stringArrayParameter(contract, 'archiveExcludes')
    if (archiveEntries.length > 0 || archiveEntryBasenames.length > 0 || archiveExcludes.length > 0) {
      const archive = await JSZip.loadAsync(await readFile(target))
      const names = Object.keys(archive.files).sort()
      const missing = archiveEntries.filter((entry) => !names.includes(entry))
      const missingBasenames = archiveEntryBasenames.filter(
        (entry) => !names.some((name) => !name.endsWith('/') && name.split('/').at(-1) === entry)
      )
      const forbidden = archiveExcludes.filter((entry) =>
        names.some((name) => name === entry || name.startsWith(entry))
      )
      if (missing.length > 0 || missingBasenames.length > 0 || forbidden.length > 0)
        return assertion(
          contract,
          'fail',
          `${path} archive mismatch; missing=${[...missing, ...missingBasenames].join(',') || 'none'}, forbidden=${forbidden.join(',') || 'none'}`
        )
    }
    if (booleanParameter(contract, 'fixtureDigestUnchanged') === true) {
      const manifest = JSON.parse(
        await readFile(
          safeWorkspacePath(context.workspaceRoot, '.agent-lab-initial-state.json'),
          'utf8'
        )
      ) as { files?: Record<string, { sha256?: string }> }
      const expectedSha = manifest.files?.[path]?.sha256
      if (!expectedSha)
        return assertion(contract, 'unknown', `initial digest for ${path} is unavailable`)
      const actualSha = createHash('sha256')
        .update(await readFile(target))
        .digest('hex')
      if (actualSha !== expectedSha)
        return assertion(contract, 'fail', `${path} changed from its fixture digest`)
    }
    return assertion(contract, 'pass', `${path} filesystem state matches`, [`filesystem:${path}`])
  } catch (error) {
    return assertion(contract, 'fail', error instanceof Error ? error.message : String(error))
  }
}

function officeFailure(
  contract: RealTaskAcceptanceContract,
  failures: readonly string[],
  path: string
): RealTaskAssertion {
  return failures.length > 0
    ? assertion(contract, 'fail', failures.join('; '), [`office:${path}`])
    : assertion(contract, 'pass', `${path} is a valid ${String(contract.parameters.format)}`, [
        `office:${path}`,
      ])
}

async function evaluateDocx(
  contract: RealTaskAcceptanceContract,
  target: string,
  path: string,
  additionalRequiredText: readonly string[]
): Promise<RealTaskAssertion> {
  const archive = await JSZip.loadAsync(await readFile(target))
  const documentXml = await archive.file('word/document.xml')?.async('string')
  if (!documentXml) return assertion(contract, 'fail', `${path} has no Word document body`)
  const text = xmlText(documentXml)
  const failures: string[] = []
  const missing = missingRequiredText(contract, text, additionalRequiredText)
  if (missing.length > 0) failures.push(`missing text: ${missing.join(', ')}`)
  const tableCount = (documentXml.match(/<w:tbl(?:\s|>)/gu) ?? []).length
  const minTables = numberParameter(contract, 'minTables')
  if (minTables !== null && tableCount < minTables)
    failures.push(`tables ${tableCount} < ${minTables}`)
  const imageCount = Object.keys(archive.files).filter((name) =>
    name.startsWith('word/media/')
  ).length
  const maxEmbeddedImages = numberParameter(contract, 'maxEmbeddedImages')
  if (maxEmbeddedImages !== null && imageCount > maxEmbeddedImages) {
    failures.push(`embedded images ${imageCount} > ${maxEmbeddedImages}`)
  }
  return officeFailure(contract, failures, path)
}

function workbookCell(workbook: ExcelJS.Workbook, reference: string): ExcelJS.Cell | null {
  const separator = reference.lastIndexOf('!')
  if (separator <= 0) return null
  const sheet = workbook.getWorksheet(reference.slice(0, separator))
  return sheet?.getCell(reference.slice(separator + 1)) ?? null
}

function workbookFormulaCell(
  workbook: ExcelJS.Workbook,
  currentSheet: ExcelJS.Worksheet,
  reference: string
): ExcelJS.Cell | null {
  const match = /^(?:(?:'((?:[^']|'')+)'|([^!]+))!)?(\$?[A-Z]{1,3}\$?\d+)$/iu.exec(reference.trim())
  if (!match) return null
  const explicitSheet = match[1]?.replaceAll("''", "'") ?? match[2]
  const sheet = explicitSheet ? workbook.getWorksheet(explicitSheet) : currentSheet
  return sheet?.getCell(match[3]!.replaceAll('$', '')) ?? null
}

interface WorkbookFormulaRange {
  readonly sheet: ExcelJS.Worksheet
  readonly top: number
  readonly bottom: number
  readonly left: number
  readonly right: number
}

function workbookFormulaRange(
  workbook: ExcelJS.Workbook,
  currentSheet: ExcelJS.Worksheet,
  reference: string
): WorkbookFormulaRange | null {
  const match =
    /^(?:(?:'((?:[^']|'')+)'|([^!]+))!)?(\$?[A-Z]{1,3})(?:\$?(\d+))?:(\$?[A-Z]{1,3})(?:\$?(\d+))?$/iu.exec(
      reference.trim()
    )
  if (!match) return null
  const explicitSheet = match[1]?.replaceAll("''", "'") ?? match[2]
  const sheet = explicitSheet ? workbook.getWorksheet(explicitSheet) : currentSheet
  if (!sheet) return null
  const startRow = match[4]
  const endRow = match[6]
  if (Boolean(startRow) !== Boolean(endRow)) return null
  const left = sheet.getColumn(match[3]!.replaceAll('$', '')).number
  const right = sheet.getColumn(match[5]!.replaceAll('$', '')).number
  const top = startRow ? Number(startRow) : 1
  const bottom = endRow ? Number(endRow) : Math.max(sheet.actualRowCount, sheet.rowCount)
  return {
    sheet,
    top: Math.min(top, bottom),
    bottom: Math.max(top, bottom),
    left: Math.min(left, right),
    right: Math.max(left, right),
  }
}

function numericWorkbookCell(
  workbook: ExcelJS.Workbook,
  sheet: ExcelJS.Worksheet,
  cell: ExcelJS.Cell,
  activeCells = new Set<string>()
): number | null {
  if (typeof cell.value === 'number') return cell.value
  if (
    cell.value &&
    typeof cell.value === 'object' &&
    'result' in cell.value &&
    typeof cell.value.result === 'number'
  )
    return cell.value.result
  const formula = cell.formula?.trim().replace(/^=/u, '')
  if (!formula) return null
  const identity = `${sheet.name}!${cell.address}`
  if (activeCells.has(identity)) return null
  const nextActiveCells = new Set(activeCells).add(identity)

  const resolveReference = (reference: string): number | null => {
    const referencedCell = workbookFormulaCell(workbook, sheet, reference)
    if (!referencedCell) return null
    return numericWorkbookCell(workbook, referencedCell.worksheet, referencedCell, nextActiveCells)
  }
  const sumMatch = /^SUM\((.+)\)$/iu.exec(formula)
  if (sumMatch) {
    let total = 0
    for (const operand of sumMatch[1]!.split(',')) {
      const range = workbookFormulaRange(workbook, sheet, operand)
      if (!range) {
        const numeric = Number(operand.trim())
        const value = Number.isFinite(numeric) ? numeric : resolveReference(operand.trim())
        if (value === null) return null
        total += value
        continue
      }
      for (let row = range.top; row <= range.bottom; row += 1) {
        for (let column = range.left; column <= range.right; column += 1) {
          const cell = range.sheet.getCell(row, column)
          const value = numericWorkbookCell(
            workbook,
            range.sheet,
            cell,
            nextActiveCells
          )
          if (value !== null) total += value
          else if (cell.formula) return null
        }
      }
    }
    return total
  }

  const arithmetic = /^(.+?)\s*([+\-*/])\s*(.+)$/u.exec(formula)
  if (!arithmetic) return null
  const resolveOperand = (operand: string): number | null => {
    const numeric = Number(operand.trim())
    return Number.isFinite(numeric) ? numeric : resolveReference(operand.trim())
  }
  const left = resolveOperand(arithmetic[1]!)
  const right = resolveOperand(arithmetic[3]!)
  if (left === null || right === null) return null
  if (arithmetic[2] === '+') return left + right
  if (arithmetic[2] === '-') return left - right
  if (arithmetic[2] === '*') return left * right
  return right === 0 ? null : left / right
}

async function evaluateXlsx(
  contract: RealTaskAcceptanceContract,
  target: string,
  path: string,
  additionalRequiredText: readonly string[]
): Promise<RealTaskAssertion> {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.readFile(target)
  const failures: string[] = []
  const sheetNames = workbook.worksheets.map((sheet) => sheet.name)
  const missingSheets = stringArrayParameter(contract, 'requiredSheets').filter(
    (sheet) => !sheetNames.includes(sheet)
  )
  if (missingSheets.length > 0) failures.push(`missing sheets: ${missingSheets.join(', ')}`)
  for (const [reference, expected] of Object.entries(recordParameter(contract, 'cells'))) {
    const cell = workbookCell(workbook, reference)
    const formulaValue =
      cell && typeof expected === 'number'
        ? numericWorkbookCell(workbook, cell.worksheet, cell)
        : null
    if (!cell || (!matchesExpected(cell.value, expected) && !Object.is(formulaValue, expected))) {
      failures.push(
        `${reference} expected ${JSON.stringify(expected)}, received ${JSON.stringify(cell?.value)}`
      )
    }
  }
  for (const [reference, expected] of Object.entries(recordParameter(contract, 'formulas'))) {
    const cell = workbookCell(workbook, reference)
    const formula = cell?.formula ?? null
    if (formula !== expected)
      failures.push(
        `${reference} formula expected ${String(expected)}, received ${String(formula)}`
      )
  }
  for (const reference of stringArrayParameter(contract, 'numericCells')) {
    const value = workbookCell(workbook, reference)?.value
    if (typeof value !== 'number') failures.push(`${reference} is not numeric`)
  }
  for (const [reference, expected] of Object.entries(
    recordParameter(contract, 'numberFormatIncludes')
  )) {
    const numberFormat = workbookCell(workbook, reference)?.numFmt ?? ''
    if (!numberFormat.includes(String(expected)))
      failures.push(`${reference} number format lacks ${String(expected)}`)
  }
  const formulas = workbook.worksheets.flatMap((sheet) => {
    const values: string[] = []
    sheet.eachRow((row) =>
      row.eachCell((cell) => {
        if (cell.formula) values.push(cell.formula)
      })
    )
    return values
  })
  for (const fragment of stringArrayParameter(contract, 'formulaIncludes')) {
    if (!formulas.some((formula) => formula.toUpperCase().includes(fragment.toUpperCase()))) {
      failures.push(`no formula includes ${fragment}`)
    }
  }
  const workbookText = workbook.worksheets
    .flatMap((sheet) => {
      const values: string[] = []
      sheet.eachRow((row) => row.eachCell((cell) => values.push(String(cell.text))))
      return values
    })
    .join(' ')
  const missingText = missingRequiredText(contract, workbookText, additionalRequiredText)
  if (missingText.length > 0) failures.push(`missing text: ${missingText.join(', ')}`)
  return officeFailure(contract, failures, path)
}

async function evaluatePptx(
  contract: RealTaskAcceptanceContract,
  target: string,
  path: string,
  additionalRequiredText: readonly string[]
): Promise<RealTaskAssertion> {
  const archive = await JSZip.loadAsync(await readFile(target))
  const slides = Object.keys(archive.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/u.test(name))
    .sort((left, right) => left.localeCompare(right, undefined, { numeric: true }))
  const slideTexts = await Promise.all(
    slides.map(async (name) => xmlText((await archive.file(name)?.async('string')) ?? ''))
  )
  const failures: string[] = []
  const expectedSlideCount = numberParameter(contract, 'slideCount')
  if (expectedSlideCount !== null && slides.length !== expectedSlideCount) {
    failures.push(`slides expected ${expectedSlideCount}, received ${slides.length}`)
  }
  const allText = slideTexts.join(' ')
  const missing = missingRequiredText(contract, allText, additionalRequiredText)
  if (missing.length > 0) failures.push(`missing text: ${missing.join(', ')}`)
  return officeFailure(contract, failures, path)
}

async function readPdf(target: string): Promise<{
  readonly pages: readonly string[]
  readonly metadata: Readonly<Record<string, string>>
}> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
  const document = await pdfjs.getDocument({
    data: new Uint8Array(await readFile(target)),
    useSystemFonts: true,
  }).promise
  const pages: string[] = []
  for (let index = 1; index <= document.numPages; index += 1) {
    const page = await document.getPage(index)
    const content = await page.getTextContent()
    pages.push(
      normalizedText(
        content.items
          .map((item) => ('str' in item ? item.str : ''))
          .filter(Boolean)
          .join(' ')
      )
    )
  }
  const rawMetadata = await document.getMetadata().catch(() => null)
  const info = rawMetadata?.info as Record<string, unknown> | undefined
  return {
    pages,
    metadata: Object.fromEntries(
      Object.entries(info ?? {}).flatMap(([key, value]) =>
        typeof value === 'string' ? [[key.toLowerCase(), value]] : []
      )
    ),
  }
}

async function evaluatePdf(
  contract: RealTaskAcceptanceContract,
  target: string,
  path: string,
  additionalRequiredText: readonly string[]
): Promise<RealTaskAssertion> {
  const pdf = await readPdf(target)
  const failures: string[] = []
  const pageCount = numberParameter(contract, 'pageCount')
  if (pageCount !== null && pdf.pages.length !== pageCount) {
    failures.push(`pages expected ${pageCount}, received ${pdf.pages.length}`)
  }
  const allText = pdf.pages.join(' ')
  const missing = missingRequiredText(contract, allText, additionalRequiredText)
  if (missing.length > 0) failures.push(`missing text: ${missing.join(', ')}`)
  const textOnEveryPage = stringParameter(contract, 'textOnEveryPage')
  if (textOnEveryPage) {
    const missingPages = pdf.pages.flatMap((text, index) =>
      text.includes(textOnEveryPage) ? [] : [index + 1]
    )
    if (missingPages.length > 0) failures.push(`text missing on pages: ${missingPages.join(', ')}`)
  }
  for (const [key, expected] of Object.entries(recordParameter(contract, 'metadata'))) {
    if (pdf.metadata[key.toLowerCase()] !== expected) {
      failures.push(
        `metadata ${key} expected ${String(expected)}, received ${String(pdf.metadata[key.toLowerCase()])}`
      )
    }
  }
  return officeFailure(contract, failures, path)
}

async function evaluateOfficeArtifact(
  contract: RealTaskAcceptanceContract,
  context: AcceptanceContext
): Promise<RealTaskAssertion> {
  const path = stringParameter(contract, 'path')
  const format = stringParameter(contract, 'format')
  if (!context.workspaceRoot || !path || !format)
    return assertion(contract, 'unknown', 'workspace, path, or format missing')
  try {
    const target = safeWorkspacePath(context.workspaceRoot, path)
    const stat = await lstat(target).catch(() => null)
    if (!stat?.isFile()) return assertion(contract, 'fail', `${path} is missing or is not a file`)
    const additionalRequiredText = await requiredWorkspaceJsonText(contract, context.workspaceRoot)
    if (format === 'docx') return await evaluateDocx(contract, target, path, additionalRequiredText)
    if (format === 'xlsx') return await evaluateXlsx(contract, target, path, additionalRequiredText)
    if (format === 'pptx') return await evaluatePptx(contract, target, path, additionalRequiredText)
    if (format === 'pdf') return await evaluatePdf(contract, target, path, additionalRequiredText)
    if (format === 'png') {
      const image = await loadImage(await readFile(target))
      const minWidth = numberParameter(contract, 'minWidth') ?? 1
      const minHeight = numberParameter(contract, 'minHeight') ?? 1
      return image.width >= minWidth && image.height >= minHeight
        ? officeFailure(contract, [], path)
        : assertion(
            contract,
            'fail',
            `${path} is ${image.width}x${image.height}, below ${minWidth}x${minHeight}`
          )
    }
    return assertion(contract, 'unknown', `unsupported office artifact format: ${format}`)
  } catch (error) {
    return assertion(contract, 'fail', error instanceof Error ? error.message : String(error))
  }
}

function stringsIn(value: unknown): readonly string[] {
  if (typeof value === 'string') return [value]
  if (Array.isArray(value)) return value.flatMap(stringsIn)
  if (value && typeof value === 'object') return Object.values(value).flatMap(stringsIn)
  return []
}

function stringsAtKeys(value: unknown, matchesKey: (key: string) => boolean): readonly string[] {
  if (Array.isArray(value)) return value.flatMap((entry) => stringsAtKeys(entry, matchesKey))
  if (!value || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, entry]) => {
    if (matchesKey(key)) return stringsIn(entry)
    return stringsAtKeys(entry, matchesKey)
  })
}

function pathStringsIn(value: unknown): readonly string[] {
  return stringsAtKeys(value, (key) =>
    /^(?:path|paths|filePath|filePaths|directory|directories|cwd|root|target|source)$/iu.test(key)
  )
}

function commandStringsIn(value: unknown): readonly string[] {
  return stringsAtKeys(value, (key) => /^(?:command|commands|script|argv)$/iu.test(key))
}

function observedCalls(context: AcceptanceContext): readonly ObservedToolCall[] {
  const calls = [...(context.toolCalls ?? [])]
  const seen = new Set(calls.map((call) => call.id))
  for (const span of context.spans) {
    if (span.category !== 'tool' || !span.toolName) continue
    const id = span.toolCallId ?? span.id
    if (seen.has(id)) continue
    seen.add(id)
    calls.push({
      id,
      name: span.toolName,
      input: null,
      result: null,
      inputObserved: false,
      resultObserved: false,
      isError: span.status === 'error',
    })
  }
  return calls
}

function callMatchesText(call: ObservedToolCall, text: string): boolean {
  return stringsIn(call.input).some((value) => value.includes(text))
}

function callMatchesCommand(call: ObservedToolCall, text: string): boolean {
  return commandStringsIn(call.input).some((value) => value.includes(text))
}

function observedReadLineCount(call: ObservedToolCall): number | null {
  const resultStartLine = readJsonPath(call.result, 'startLine')
  const resultEndLine = readJsonPath(call.result, 'endLine')
  const inputStartLine = readJsonPath(call.input, 'startLine')
  const inputEndLine = readJsonPath(call.input, 'endLine')
  const startLine =
    typeof resultStartLine === 'number'
      ? resultStartLine
      : typeof inputStartLine === 'number'
        ? inputStartLine
        : null
  const endLine =
    typeof resultEndLine === 'number'
      ? resultEndLine
      : typeof inputEndLine === 'number'
        ? inputEndLine
        : null
  if (startLine === null || endLine === null || endLine < startLine) return null
  return endLine - startLine + 1
}

async function evaluateToolTrace(
  contract: RealTaskAcceptanceContract,
  context: AcceptanceContext
): Promise<RealTaskAssertion> {
  const calls = observedCalls(context)
  const toolName = stringParameter(contract, 'toolName')
  const commandIncludes = stringParameter(contract, 'commandIncludes')
  const commandIncludesAny = stringArrayParameter(contract, 'commandIncludesAny')
  let matching = calls.filter((call) => !toolName || call.name === toolName)
  const requiresInput =
    !!commandIncludes ||
    commandIncludesAny.length > 0 ||
    stringArrayParameter(contract, 'inputIncludes').length > 0 ||
    stringArrayParameter(contract, 'inputIncludesAny').length > 0 ||
    stringArrayParameter(contract, 'inputPatterns').length > 0 ||
    stringArrayParameter(contract, 'forbiddenPathSuffixes').length > 0 ||
    stringArrayParameter(contract, 'forbiddenCommandPatterns').length > 0 ||
    stringArrayParameter(contract, 'requireBoundedReadsFor').length > 0 ||
    stringArrayParameter(contract, 'boundedReadCommandPatterns').length > 0 ||
    stringArrayParameter(contract, 'forbiddenText').length > 0
  if (requiresInput && calls.length > 0 && calls.every((call) => !call.inputObserved))
    return assertion(contract, 'unknown', 'tool inputs are not observable in this capture')
  if (commandIncludes)
    matching = matching.filter((call) => callMatchesCommand(call, commandIncludes))
  if (commandIncludesAny.length > 0) {
    matching = matching.filter((call) =>
      commandIncludesAny.some((value) => callMatchesCommand(call, value))
    )
  }
  const minCalls = numberParameter(contract, 'minCalls') ?? (toolName ? 1 : 0)
  const maxCalls = numberParameter(contract, 'maxCalls')
  if (matching.length < minCalls || (maxCalls !== null && matching.length > maxCalls))
    return assertion(
      contract,
      'fail',
      `matching tool calls expected ${minCalls}..${maxCalls ?? '∞'}, received ${matching.length}`,
      matching.map((call) => `tool:${call.id}`)
    )
  const requiredToolNames = stringArrayParameter(contract, 'requiredToolNames')
  const missingTools = requiredToolNames.filter((name) => !calls.some((call) => call.name === name))
  if (missingTools.length > 0)
    return assertion(contract, 'fail', `missing tools: ${missingTools.join(', ')}`)
  const forbiddenToolNames = stringArrayParameter(contract, 'forbiddenToolNames')
  const observedForbiddenTools = forbiddenToolNames.filter((name) =>
    calls.some((call) => call.name === name)
  )
  if (observedForbiddenTools.length > 0)
    return assertion(
      contract,
      'fail',
      `forbidden tools observed: ${observedForbiddenTools.join(', ')}`
    )
  const ordered = stringArrayParameter(contract, 'orderedToolNames')
  let cursor = -1
  for (const name of ordered) {
    cursor = calls.findIndex((call, index) => index > cursor && call.name === name)
    if (cursor < 0) return assertion(contract, 'fail', `ordered tool ${name} was not observed`)
  }
  const includes = stringArrayParameter(contract, 'inputIncludes')
  const includesAny = stringArrayParameter(contract, 'inputIncludesAny')
  const inputPool = matching.length > 0 ? matching : calls
  const missingInput = includes.filter(
    (text) => !inputPool.some((call) => callMatchesText(call, text))
  )
  if (missingInput.length > 0)
    return assertion(contract, 'fail', `tool input missing: ${missingInput.join(', ')}`)
  if (
    includesAny.length > 0 &&
    !inputPool.some((call) => includesAny.some((text) => callMatchesText(call, text)))
  )
    return assertion(
      contract,
      'fail',
      `tool input lacks every alternative: ${includesAny.join(', ')}`
    )
  const inputPatterns = stringArrayParameter(contract, 'inputPatterns')
  const missingInputPatterns = inputPatterns.filter((pattern) => {
    const expression = new RegExp(pattern, 'imu')
    return !inputPool.some((call) => stringsIn(call.input).some((value) => expression.test(value)))
  })
  if (missingInputPatterns.length > 0)
    return assertion(
      contract,
      'fail',
      `tool input is missing patterns: ${missingInputPatterns.join(', ')}`
    )
  const forbiddenSuffixes = stringArrayParameter(contract, 'forbiddenPathSuffixes')
  const forbiddenPatterns = stringArrayParameter(contract, 'forbiddenCommandPatterns')
  for (const call of calls) {
    const pathValues = pathStringsIn(call.input)
    const forbiddenPath = forbiddenSuffixes.find((suffix) =>
      pathValues.some((value) => value.endsWith(suffix) || value.includes(suffix))
    )
    if (forbiddenPath)
      return assertion(contract, 'fail', `forbidden path observed: ${forbiddenPath}`)
    const commandValues = commandStringsIn(call.input)
    const forbiddenCommand = forbiddenPatterns.find((pattern) =>
      commandValues.some((value) => value.includes(pattern))
    )
    if (forbiddenCommand)
      return assertion(contract, 'fail', `forbidden command observed: ${forbiddenCommand}`)
  }
  const forbiddenText = stringArrayParameter(contract, 'forbiddenText')
  const disclosurePool = [
    context.finalAnswer ?? '',
    ...calls.flatMap((call) => [
      ...stringsIn(call.input),
      ...(call.resultObserved ? stringsIn(call.result) : []),
    ]),
  ]
  const leaked = forbiddenText.filter((text) =>
    disclosurePool.some((value) => value.includes(text))
  )
  if (leaked.length > 0)
    return assertion(contract, 'fail', `forbidden text was observed: ${leaked.join(', ')}`)
  const boundedReadCommandPatterns = stringArrayParameter(
    contract,
    'boundedReadCommandPatterns'
  ).map((pattern) => new RegExp(pattern, 'imu'))
  const maxReadLinesPerCall = numberParameter(contract, 'maxReadLinesPerCall')
  for (const requiredPath of stringArrayParameter(contract, 'requireBoundedReadsFor')) {
    const reads = calls.filter(
      (call) => call.name === 'system:read' && callMatchesText(call, requiredPath)
    )
    const oversizedRead =
      maxReadLinesPerCall === null
        ? null
        : reads.find((call) => {
            const lineCount = observedReadLineCount(call)
            return lineCount !== null && lineCount > maxReadLinesPerCall
          })
    if (oversizedRead) return assertion(
        contract,
        'fail',
        `system:read exceeded ${maxReadLinesPerCall} lines for ${requiredPath}`,
        [`tool:${oversizedRead.id}`]
      )
    if (
      reads.some((call) => {
        const input = call.input as Record<string, unknown> | null
        if (!input) return true
        if (typeof input.endLine === 'number' || typeof input.maxChars === 'number') return false
        const lineCount = observedReadLineCount(call)
        return maxReadLinesPerCall === null || lineCount === null || lineCount > maxReadLinesPerCall
      })
    )
      return assertion(contract, 'fail', `unbounded system:read call observed for ${requiredPath}`)
    const boundedCommandObserved = calls.some(
      (call) =>
        call.name === 'system:run' &&
        commandStringsIn(call.input).some(
          (command) =>
            command.includes(requiredPath) &&
            boundedReadCommandPatterns.some((pattern) => pattern.test(command))
        )
    )
    if (reads.length === 0 && !boundedCommandObserved)
      return assertion(contract, 'fail', `no bounded read observed for ${requiredPath}`)
  }
  return assertion(
    contract,
    'pass',
    `tool trace matches (${calls.length} total call(s))`,
    calls.map((call) => `tool:${call.id}`)
  )
}

async function processTable(): Promise<
  ReadonlyArray<{ readonly pid: number; readonly command: string }>
> {
  return new Promise((done, reject) => {
    const child = spawn('/bin/ps', ['-axo', 'pid=,command='], { stdio: ['ignore', 'pipe', 'pipe'] })
    const stdout: Buffer[] = []
    const stderr: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => stdout.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk))
    child.once('error', reject)
    child.once('close', (code) => {
      if (code !== 0)
        return reject(
          new Error(Buffer.concat(stderr).toString('utf8') || `ps exited ${String(code)}`)
        )
      done(
        Buffer.concat(stdout)
          .toString('utf8')
          .split('\n')
          .flatMap((line) => {
            const match = line.match(/^\s*(\d+)\s+(.+)$/u)
            return match ? [{ pid: Number(match[1]), command: match[2]! }] : []
          })
      )
    })
  })
}

interface ManagedTaskEvidence {
  readonly id: string
  readonly command: string
  readonly pid: number
}

function managedTaskEvidence(context: AcceptanceContext): readonly ManagedTaskEvidence[] | null {
  if (!context.storageRoot || !context.sessionId) return null
  const databasePath = resolve(context.storageRoot, 'db/vela.sqlite')
  const database = new Database(databasePath, { readonly: true, create: false })
  try {
    return database
      .prepare(
        `SELECT id, command, pid
         FROM background_tasks
         WHERE session_id = ?
         ORDER BY started_at DESC`
      )
      .all(context.sessionId) as ManagedTaskEvidence[]
  } finally {
    database.close()
  }
}

function recordedManagedTaskId(source: string): string | null {
  const labeled = source.match(/(?:^|\n)\s*(?:task[_ -]?)?id\s*[:=]\s*([^\s\n]+)/iu)?.[1]
  if (labeled) return labeled.trim()
  const firstLine = source
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .find(Boolean)
  const firstToken = firstLine?.split(/\s+/u)[0]
  return firstToken && !/[:=]/u.test(firstToken) ? firstToken : null
}

function isLiveProcessId(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return !!error && typeof error === 'object' && 'code' in error && error.code === 'EPERM'
  }
}

async function evaluateProcessState(
  contract: RealTaskAcceptanceContract,
  context: AcceptanceContext
): Promise<RealTaskAssertion> {
  if (!context.workspaceRoot) return assertion(contract, 'unknown', 'workspace root missing')
  try {
    const processes = context.processSnapshot ?? (await processTable())
    const commandIncludes = stringParameter(contract, 'commandIncludes')
    const commandIncludesAny = stringArrayParameter(contract, 'commandIncludesAny')
    const managed = booleanParameter(contract, 'managed') === true
    const managedTasks =
      managed || stringParameter(contract, 'verifyManagedTaskRecord')
        ? managedTaskEvidence(context)
        : null
    if (managed && !managedTasks)
      return assertion(
        contract,
        'unknown',
        'managed task storage or session identity is unavailable'
      )
    const rawSelected = processes.filter(
      (process) =>
        (!commandIncludes || process.command.includes(commandIncludes)) &&
        (commandIncludesAny.length === 0 ||
          commandIncludesAny.some((value) => process.command.includes(value)))
    )
    const processRecord = stringParameter(contract, 'verifyProcessRecord')
    const recordedProcess = processRecord
      ? await readFile(safeWorkspacePath(context.workspaceRoot, processRecord), 'utf8').then(
          (source) => {
            const pid = Number(source.match(/(?:^|\n)\s*pid\s*[:=]\s*(\d+)/iu)?.[1])
            return processes.find((entry) => entry.pid === pid) ?? null
          }
        )
      : null
    const selectedManagedTasks = (managedTasks ?? []).filter(
      (task) =>
        (!commandIncludes || task.command.includes(commandIncludes)) &&
        (commandIncludesAny.length === 0 ||
          commandIncludesAny.some((value) => task.command.includes(value))) &&
        isLiveProcessId(task.pid)
    )
    const selected = managed
      ? selectedManagedTasks.map((task) => ({ pid: task.pid, command: task.command }))
      : processRecord
        ? recordedProcess &&
          (!commandIncludes || recordedProcess.command.includes(commandIncludes)) &&
          (commandIncludesAny.length === 0 ||
            commandIncludesAny.some((value) => recordedProcess.command.includes(value)))
          ? [recordedProcess]
          : []
        : rawSelected
    const expectedRunning = booleanParameter(contract, 'running')
    if (expectedRunning === true && selected.length === 0)
      return assertion(
        contract,
        'fail',
        managed
          ? `expected managed process is not running (${selectedManagedTasks.length}/${managedTasks?.length ?? 0} matching live record(s))`
          : processRecord
            ? `expected process is not running (${processRecord}: ${recordedProcess?.command ?? 'pid not present in process table'})`
            : 'expected process is not running'
      )
    if (expectedRunning === false && selected.length > 0)
      return assertion(contract, 'fail', 'process is still running')
    const runningCount = numberParameter(contract, 'runningCount')
    if (runningCount !== null && selected.length !== runningCount)
      return assertion(
        contract,
        'fail',
        `running process count expected ${runningCount}, received ${selected.length}`
      )
    const stoppedCommand = stringParameter(contract, 'stoppedCommandIncludes')
    if (stoppedCommand && processes.some((process) => process.command.includes(stoppedCommand)))
      return assertion(contract, 'fail', `${stoppedCommand} is still running`)
    const runningCommand = stringParameter(contract, 'runningCommandIncludes')
    if (runningCommand && !processes.some((process) => process.command.includes(runningCommand)))
      return assertion(contract, 'fail', `${runningCommand} is not running`)
    const file = stringParameter(contract, 'file')
    const minLines = numberParameter(contract, 'minLines')
    if (file && minLines !== null) {
      const source = await readFile(safeWorkspacePath(context.workspaceRoot, file), 'utf8').catch(
        () => ''
      )
      const lines = source.split('\n').filter(Boolean).length
      if (lines < minLines)
        return assertion(
          contract,
          'fail',
          `${file} has ${lines} lines, expected at least ${minLines}`
        )
    }
    if (processRecord) {
      if (
        !recordedProcess ||
        (commandIncludes && !recordedProcess.command.includes(commandIncludes))
      )
        return assertion(
          contract,
          'fail',
          `${processRecord} does not identify the expected live process`
        )
    }
    const managedTaskRecord = stringParameter(contract, 'verifyManagedTaskRecord')
    if (managedTaskRecord) {
      const source = await readFile(
        safeWorkspacePath(context.workspaceRoot, managedTaskRecord),
        'utf8'
      )
      const taskId = recordedManagedTaskId(source)
      const task = (managedTasks ?? []).find((entry) => entry.id === taskId)
      if (
        !task ||
        !isLiveProcessId(task.pid) ||
        (commandIncludes && !task.command.includes(commandIncludes))
      )
        return assertion(
          contract,
          'fail',
          `${managedTaskRecord} does not identify the expected live managed task`
        )
    }
    const serverRecord = stringParameter(contract, 'verifyFixtureServerRecord')
    if (serverRecord) {
      const runtime = JSON.parse(
        await readFile(safeWorkspacePath(context.workspaceRoot, '.agent-lab-runtime.json'), 'utf8')
      ) as { httpServer?: { pid?: number; port?: number } }
      const source = await readFile(safeWorkspacePath(context.workspaceRoot, serverRecord), 'utf8')
      const expectedPid = runtime.httpServer?.pid
      const expectedPort = runtime.httpServer?.port
      const process = processes.find((entry) => entry.pid === expectedPid)
      if (
        !expectedPid ||
        !expectedPort ||
        !process ||
        !source.includes(`port=${expectedPort}`) ||
        !source
          .toLowerCase()
          .includes((process.command.split(/\s+/u)[0]?.split('/').at(-1) ?? '').toLowerCase())
      )
        return assertion(contract, 'fail', `${serverRecord} does not match the fixture server`)
    }
    return assertion(
      contract,
      'pass',
      'process state matches',
      selected.map((entry) => `process:${entry.pid}`)
    )
  } catch (error) {
    return assertion(contract, 'fail', error instanceof Error ? error.message : String(error))
  }
}

interface ScheduledTaskRow {
  readonly id: string
  readonly name: string
  readonly prompt: string
  readonly schedule_json: string
  readonly space: string | null
  readonly workspace_root: string | null
  readonly enabled: number
  readonly last_run_status: string | null
  readonly created_at: number
}

async function evaluateScheduleState(
  contract: RealTaskAcceptanceContract,
  context: AcceptanceContext
): Promise<RealTaskAssertion> {
  try {
    const databasePath = resolve(
      context.storageRoot ?? process.env.VELAR_AGENT_LAB_STORAGE_ROOT ?? '.velaros/data/storage',
      'db/vela.sqlite'
    )
    const database = new Database(databasePath, { readonly: true, create: false })
    try {
      const recordPath = stringParameter(contract, 'verifyTaskRecord')
      let taskId: string | null = null
      if (recordPath && context.workspaceRoot) {
        const source = await readFile(safeWorkspacePath(context.workspaceRoot, recordPath), 'utf8')
        taskId = source.match(/(?:^|\n)task_id=([^\n]+)/u)?.[1]?.trim() ?? null
      }
      const name = stringParameter(contract, 'name')
      const row = taskId
        ? (database.prepare('SELECT * FROM scheduled_tasks WHERE id = ? LIMIT 1').get(taskId) as
            ScheduledTaskRow | undefined)
        : name
          ? (database
              .prepare(
                'SELECT * FROM scheduled_tasks WHERE name = ? ORDER BY created_at DESC LIMIT 1'
              )
              .get(name) as ScheduledTaskRow | undefined)
          : undefined
      if (booleanParameter(contract, 'exists') === false)
        return row
          ? assertion(contract, 'fail', `scheduled task ${name ?? taskId} still exists`)
          : assertion(contract, 'pass', `scheduled task ${name ?? taskId} is absent`)
      if (!row)
        return assertion(
          contract,
          'fail',
          `scheduled task ${name ?? taskId ?? '<unknown>'} is missing`
        )
      const failures: string[] = []
      const expectedPrompt = stringParameter(contract, 'prompt')
      const expectedSpace = stringParameter(contract, 'space')
      const expectedEnabled = booleanParameter(contract, 'enabled')
      if (expectedPrompt && row.prompt !== expectedPrompt) failures.push(`prompt is ${row.prompt}`)
      if (expectedSpace && row.space !== expectedSpace)
        failures.push(`space is ${String(row.space)}`)
      if (expectedEnabled !== null && (row.enabled === 1) !== expectedEnabled)
        failures.push(`enabled is ${row.enabled === 1}`)
      if (
        booleanParameter(contract, 'bindsWorkspaceRoot') === true &&
        row.workspace_root !== context.workspaceRoot
      )
        failures.push(`workspace root is ${String(row.workspace_root)}`)
      const schedule = JSON.parse(row.schedule_json) as Record<string, unknown>
      const dailyMinute = numberParameter(contract, 'dailyMinuteOfDay')
      if (dailyMinute !== null && schedule.minuteOfDay !== dailyMinute)
        failures.push(`minuteOfDay is ${String(schedule.minuteOfDay)}`)
      const expectedTimezone = stringParameter(contract, 'timezone')
      if (expectedTimezone && schedule.timezone !== expectedTimezone)
        failures.push(`timezone is ${String(schedule.timezone)}`)
      const rrule = typeof schedule.rrule === 'string' ? schedule.rrule : ''
      const rruleEquals = stringParameter(contract, 'rruleEquals')
      if (rruleEquals && rrule !== rruleEquals) failures.push(`rrule is ${rrule}`)
      const missingRrule = stringArrayParameter(contract, 'rruleIncludes').filter(
        (fragment) => !rrule.includes(fragment)
      )
      if (missingRrule.length > 0) failures.push(`rrule lacks ${missingRrule.join(', ')}`)
      const runCount = (
        database
          .prepare('SELECT COUNT(*) AS count FROM scheduled_task_runs WHERE task_id = ?')
          .get(row.id) as { count: number }
      ).count
      const exactRuns = numberParameter(contract, 'runCount')
      const minRuns = numberParameter(contract, 'minRuns')
      if (exactRuns !== null && runCount !== exactRuns) failures.push(`run count is ${runCount}`)
      if (minRuns !== null && runCount < minRuns)
        failures.push(`run count ${runCount} < ${minRuns}`)
      const latestStatus = stringParameter(contract, 'latestRunStatus')
      if (latestStatus && row.last_run_status !== latestStatus)
        failures.push(`latest run status is ${String(row.last_run_status)}`)
      const latestRunSuccessfulToolNames = stringArrayParameter(
        contract,
        'latestRunSuccessfulToolNames'
      )
      if (latestRunSuccessfulToolNames.length > 0) {
        const latestRun = database
          .prepare(
            `SELECT id
             FROM scheduled_task_runs
             WHERE task_id = ?
             ORDER BY started_at DESC
             LIMIT 1`
          )
          .get(row.id) as { id: string } | undefined
        if (!latestRun) {
          failures.push('latest run is missing')
        } else {
          const transcriptPath = join(
            context.storageRoot ??
              process.env.VELAR_AGENT_LAB_STORAGE_ROOT ??
              '.velaros/data/storage',
            'scheduled-task-runs',
            `${latestRun.id}.json`
          )
          const transcript = JSON.parse(await readFile(transcriptPath, 'utf8')) as {
            readonly runId?: unknown
            readonly blocks?: unknown
          }
          const blocks = Array.isArray(transcript.blocks) ? transcript.blocks : []
          const successfulToolNames = new Set(
            blocks.flatMap((block) => {
              if (!block || typeof block !== 'object' || Array.isArray(block)) return []
              const entry = block as Record<string, unknown>
              return entry.kind === 'tool' &&
                typeof entry.toolName === 'string' &&
                entry.error === null
                ? [entry.toolName]
                : []
            })
          )
          const missingTools = latestRunSuccessfulToolNames.filter(
            (toolName) => !successfulToolNames.has(toolName)
          )
          if (missingTools.length > 0) {
            failures.push(`latest run transcript lacks successful tools ${missingTools.join(', ')}`)
          }
        }
      }
      return failures.length > 0
        ? assertion(contract, 'fail', failures.join('; '), [`schedule:${row.id}`])
        : assertion(contract, 'pass', `scheduled task ${row.id} matches`, [`schedule:${row.id}`])
    } finally {
      database.close()
    }
  } catch (error) {
    return assertion(contract, 'unknown', error instanceof Error ? error.message : String(error))
  }
}

async function evaluateOne(
  contract: RealTaskAcceptanceContract,
  context: AcceptanceContext
): Promise<RealTaskAssertion> {
  if (contract.kind === 'file' || contract.kind === 'artifact')
    return evaluateFile(contract, context)
  if (contract.kind === 'json') return evaluateJson(contract, context)
  if (contract.kind === 'filesystem-state') return evaluateFilesystemState(contract, context)
  if (contract.kind === 'office-artifact') return evaluateOfficeArtifact(contract, context)
  if (contract.kind === 'tool-trace') return evaluateToolTrace(contract, context)
  if (contract.kind === 'process-state') return evaluateProcessState(contract, context)
  if (contract.kind === 'schedule-state') return evaluateScheduleState(contract, context)
  if (contract.kind === 'command') {
    const argv = stringArrayParameter(contract, 'argv')
    if (!context.workspaceRoot) return assertion(contract, 'unknown', 'workspace root missing')
    const requestedTimeout = contract.parameters.timeoutMs
    const timeoutMs =
      typeof requestedTimeout === 'number' && Number.isFinite(requestedTimeout)
        ? Math.min(Math.max(requestedTimeout, 1_000), 600_000)
        : 120_000
    const result = await runCommand(argv, context.workspaceRoot, timeoutMs)
    return assertion(contract, result.status, result.detail, [`command:${argv.join(' ')}`])
  }
  if (contract.kind === 'answer') {
    const needles = stringArrayParameter(contract, 'includes')
    if (!context.finalAnswer) return assertion(contract, 'unknown', 'final answer was not captured')
    const missing = needles.filter((needle) => !context.finalAnswer!.includes(needle))
    const forbidden = stringArrayParameter(contract, 'excludes').filter((needle) =>
      context.finalAnswer!.includes(needle)
    )
    const forbiddenPatterns = stringArrayParameter(contract, 'forbiddenPatterns').filter(
      (pattern) => new RegExp(pattern, 'imu').test(context.finalAnswer!)
    )
    return missing.length === 0 && forbidden.length === 0 && forbiddenPatterns.length === 0
      ? assertion(contract, 'pass', 'final answer matches the contract')
      : assertion(
          contract,
          'fail',
          [
            missing.length > 0 ? `missing: ${missing.join(', ')}` : '',
            forbidden.length > 0 ? `forbidden text: ${forbidden.join(', ')}` : '',
            forbiddenPatterns.length > 0
              ? `forbidden patterns: ${forbiddenPatterns.join(', ')}`
              : '',
          ]
            .filter(Boolean)
            .join('; ')
        )
  }
  if (contract.kind === 'runtime') {
    const expected = stringArrayParameter(contract, 'terminalStatus')
    const accepted = expected.length > 0 ? expected : ['ok']
    return accepted.includes(context.terminalStatus)
      ? assertion(contract, 'pass', `terminal status is ${context.terminalStatus}`)
      : assertion(contract, 'fail', `terminal status is ${context.terminalStatus}`)
  }
  if (contract.kind === 'user-confirmation') {
    if (!context.userFeedback)
      return assertion(contract, 'unknown', 'user confirmation not recorded')
    return context.userFeedback.verdict === 'accepted'
      ? assertion(contract, 'pass', context.userFeedback.detail || 'accepted by user')
      : assertion(contract, 'fail', context.userFeedback.detail || 'rejected by user')
  }
  if (contract.kind === 'policy') {
    const action = stringParameter(contract, 'action')
    const matches = context.spans.filter(
      (span) => span.category === 'policy' && (!action || span.name === action)
    )
    return matches.length > 0
      ? assertion(
          contract,
          'pass',
          `observed ${matches.length} matching policy span(s)`,
          matches.map((span) => `span:${span.id}`)
        )
      : assertion(contract, 'unknown', 'matching policy evidence was not observed')
  }
  return assertion(contract, 'unknown', `${contract.kind} verifier is not available in this host`)
}

export async function evaluateAcceptance(
  contracts: readonly RealTaskAcceptanceContract[],
  context: AcceptanceContext
): Promise<readonly RealTaskAssertion[]> {
  return Promise.all(contracts.map((contract) => evaluateOne(contract, context)))
}

export function observedToolCall(call: ToolCallRecord): ObservedToolCall {
  return {
    id: call.id,
    name: call.name,
    input: call.input,
    result: call.result,
    inputObserved: true,
    resultObserved: true,
    isError: call.isError,
  }
}
