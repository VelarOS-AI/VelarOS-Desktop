// 用途：以执行体之外的磁盘、进程和结构化观测判定 Desktop Agent Lab 旅程结果。
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstat, readdir, readFile } from 'node:fs/promises'
import { dirname, isAbsolute, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import type {
  JsonObject,
  JsonValue,
  VerificationContext,
  VerificationOutcome,
  Verifier,
} from '@velaros-ai/agent-lab/protocol'
import { VerifierRegistry } from '@velaros-ai/agent-lab/runner'

const DesktopRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..')

interface GroundTruthParameters {
  readonly requiredTools: readonly string[]
  readonly files: readonly string[]
  readonly contains: Readonly<Record<string, string>>
  readonly command: readonly string[]
  readonly answerIncludes: readonly string[]
}

interface CheckRecord {
  readonly id: string
  readonly status: 'pass' | 'fail' | 'unknown'
  readonly detail: string
}

function strings(value: JsonValue | undefined): readonly string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
    : []
}

function parameters(value: JsonObject): GroundTruthParameters {
  const containsValue = value.contains
  const contains =
    containsValue && typeof containsValue === 'object' && !Array.isArray(containsValue)
      ? Object.fromEntries(
          Object.entries(containsValue).filter(
            (entry): entry is [string, string] => typeof entry[1] === 'string'
          )
        )
      : {}
  return {
    requiredTools: strings(value.requiredTools),
    files: strings(value.files),
    contains,
    command: strings(value.command),
    answerIncludes: strings(value.answerIncludes),
  }
}

function safeWorkspacePath(root: string, path: string): string {
  const target = resolve(root, path)
  const relation = relative(resolve(root), target)
  if (!relation || relation.startsWith('..') || isAbsolute(relation)) {
    throw new Error(`Verifier path escapes workspace root: ${path}`)
  }
  return target
}

function lastAssistantText(context: VerificationContext): string | null {
  const last = [...context.observation.transcript]
    .reverse()
    .find((block) => block.role === 'assistant')
  if (!last) return null
  return context.observation.transcript
    .filter((block) => block.role === 'assistant' && block.messageId === last.messageId)
    .map((block) => block.text ?? '')
    .join('\n')
    .trim()
}

async function commandCheck(argv: readonly string[], cwd: string): Promise<CheckRecord> {
  if (argv.length === 0) return { id: 'command', status: 'pass', detail: 'not requested' }
  return new Promise((resolveCheck) => {
    const child = spawn(argv[0]!, argv.slice(1), {
      cwd,
      env: { ...process.env, CI: '1' },
      shell: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    const output: Buffer[] = []
    const errors: Buffer[] = []
    child.stdout.on('data', (chunk: Buffer) => output.push(chunk))
    child.stderr.on('data', (chunk: Buffer) => errors.push(chunk))
    const timer = setTimeout(() => child.kill('SIGKILL'), 120_000)
    child.once('error', (error) => {
      clearTimeout(timer)
      resolveCheck({ id: 'command', status: 'unknown', detail: error.message })
    })
    child.once('close', (code, signal) => {
      clearTimeout(timer)
      const text = Buffer.concat([...output, ...errors])
        .toString('utf8')
        .slice(-4_000)
      resolveCheck({
        id: 'command',
        status: code === 0 ? 'pass' : 'fail',
        detail: `exit=${String(code)} signal=${signal ?? 'none'}\n${text}`.trim(),
      })
    })
  })
}

function evidence(checks: readonly CheckRecord[]): JsonObject {
  return {
    checks: checks.map((check) => ({ id: check.id, status: check.status, detail: check.detail })),
  }
}

function failure(checks: readonly CheckRecord[]): VerificationOutcome {
  const failed = checks.filter((check) => check.status === 'fail')
  return {
    kind: 'fail',
    credit: 0,
    failureClass: failed.some((check) => check.id === 'required-tools')
      ? 'tool-selection'
      : 'output-contract',
    reason: failed.map((check) => `${check.id}: ${check.detail}`).join('; '),
    evidence: evidence(checks),
  }
}

export const desktopGroundTruthVerifier: Verifier = async (context) => {
  const expected = parameters(context.criterion.parameters)
  const checks: CheckRecord[] = []
  const requested =
    expected.requiredTools.length +
    expected.files.length +
    Object.keys(expected.contains).length +
    expected.command.length +
    expected.answerIncludes.length

  if (expected.requiredTools.length > 0) {
    if (context.observation.coverage.turns === 'none') {
      checks.push({
        id: 'required-tools',
        status: 'unknown',
        detail: 'executor exposes no structured tool-call face',
      })
    } else {
      const observed = new Set(
        context.observation.turns.flatMap((turn) => turn.toolCalls.map((call) => call.name))
      )
      const missing = expected.requiredTools.filter((tool) => !observed.has(tool))
      checks.push({
        id: 'required-tools',
        status: missing.length === 0 ? 'pass' : 'fail',
        detail:
          missing.length === 0
            ? `observed ${expected.requiredTools.join(', ')}`
            : `missing ${missing.join(', ')}`,
      })
    }
  }

  if (
    expected.files.length > 0 ||
    Object.keys(expected.contains).length > 0 ||
    expected.command.length > 0
  ) {
    if (!context.workspaceRoot) {
      checks.push({ id: 'workspace', status: 'unknown', detail: 'workspace root was not observed' })
    } else {
      for (const path of expected.files) {
        const target = safeWorkspacePath(context.workspaceRoot, path)
        const exists = await lstat(target).then(
          () => true,
          () => false
        )
        checks.push({
          id: `file:${path}`,
          status: exists ? 'pass' : 'fail',
          detail: exists ? 'exists' : 'missing',
        })
      }
      for (const [path, needle] of Object.entries(expected.contains)) {
        const target = safeWorkspacePath(context.workspaceRoot, path)
        const text = await readFile(target, 'utf8').catch(() => null)
        checks.push({
          id: `contains:${path}`,
          status: text?.includes(needle) ? 'pass' : 'fail',
          detail:
            text === null
              ? 'file is unreadable'
              : text.includes(needle)
                ? `contains ${needle}`
                : `missing ${needle}`,
        })
      }
      if (expected.command.length > 0)
        checks.push(await commandCheck(expected.command, context.workspaceRoot))
    }
  }

  if (expected.answerIncludes.length > 0 || requested === 0) {
    if (context.observation.coverage.transcript === 'none') {
      checks.push({
        id: 'answer',
        status: 'unknown',
        detail: 'executor exposes no transcript face',
      })
    } else {
      const answer = lastAssistantText(context)
      const needles = requested === 0 ? [] : expected.answerIncludes
      const missing = needles.filter((needle) => !answer?.includes(needle))
      checks.push({
        id: 'answer',
        status: answer && missing.length === 0 ? 'pass' : 'fail',
        detail: !answer
          ? 'final assistant answer is empty'
          : missing.length === 0
            ? 'final answer observed'
            : `missing ${missing.join(', ')}`,
      })
    }
  }

  if (checks.some((check) => check.status === 'fail')) return failure(checks)
  if (checks.some((check) => check.status === 'unknown'))
    return {
      kind: 'void',
      cause: 'verifier-unavailable',
      detail: checks
        .filter((check) => check.status === 'unknown')
        .map((check) => check.detail)
        .join('; '),
      evidence: evidence(checks),
    }
  return { kind: 'pass', credit: 1, evidence: evidence(checks) }
}

interface RecordValue {
  readonly [key: string]: unknown
}

function record(value: unknown): RecordValue | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as RecordValue)
    : null
}

async function json(path: string): Promise<RecordValue | null> {
  return readFile(path, 'utf8')
    .then((text) => record(JSON.parse(text)))
    .catch(() => null)
}

async function waitForManifest(path: string): Promise<RecordValue | null> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    const value = await json(path)
    if (value) return value
    await new Promise<void>((resolveDelay) => setTimeout(resolveDelay, 250))
  }
  return null
}

/**
 * 镜像 main 侧存储路径服务的公开落盘分段契约，不 import 主进程代码。
 * 注释里刻意不写那个类名：dead-exports 探针的使用面索引是不剥注释的裸标识符全文匹配，
 * 提一句就会把一个真死导出照活，把棘轮基线顶红（2026-08-01 踩过）。
 */
function storageSessionDirectoryName(sessionId: string): string {
  const sanitized = sessionId
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/gu, '-')
    .replace(/^[.-]+|[.-]+$/gu, '')
  if (sanitized) return sanitized
  return `session-${createHash('sha1').update(sessionId).digest('hex').slice(0, 12)}`
}

export async function desktopStorageIntegrityVerifier(
  context: VerificationContext
): Promise<VerificationOutcome> {
  const storageRoot = resolve(
    process.env.VELAR_AGENT_LAB_CHAT_STORAGE ?? join(DesktopRoot, '.data/storage/chat')
  )
  const sessionId = context.session.externalId ?? context.session.id
  const sessionDirectoryName = storageSessionDirectoryName(sessionId)
  const sessionRoot = join(storageRoot, 'sessions', sessionDirectoryName)
  const manifestPath = join(sessionRoot, 'archive/manifest.json')
  const manifest = await waitForManifest(manifestPath)
  if (!manifest || !record(manifest.session))
    return {
      kind: 'void',
      cause: 'artifact-collection-failed',
      detail: `manifest-unreadable: ${manifestPath}`,
      evidence: { detector: 'manifest-unreadable', sessionId },
    }

  const runtime = record(record(manifest.session)?.runtime)
  const awaitingDangling =
    (runtime?.status === 'awaiting-confirmation' && !runtime.awaitingConfirmationExecutionId) ||
    (runtime?.status === 'awaiting-input' && !runtime.awaitingInputExecutionId)
  if (awaitingDangling)
    return {
      kind: 'fail',
      credit: 0,
      failureClass: 'state-corruption',
      reason: `awaiting-dangling: runtime.status=${String(runtime?.status)}`,
      evidence: { detector: 'awaiting-dangling', sessionId },
    }

  const registry = await json(join(storageRoot, 'folders.json'))
  const folders = Array.isArray(registry?.folders) ? registry.folders : null
  if (!folders)
    return {
      kind: 'void',
      cause: 'artifact-collection-failed',
      detail: 'Desktop folders.json is unavailable',
      evidence: { detector: 'manifest-unreadable', sessionId },
    }
  const registeredSessionIds = new Set<string>()
  const registeredDirectoryNames = new Set<string>()
  const dangling: string[] = []
  const sessionDirectories = new Set(await readdir(join(storageRoot, 'sessions')).catch(() => []))
  for (const folderValue of folders) {
    const folder = record(folderValue)
    if (!folder) continue
    const members = Array.isArray(folder.memberSessionIds) ? folder.memberSessionIds : []
    for (const member of members) {
      if (typeof member !== 'string') continue
      const memberDirectoryName = storageSessionDirectoryName(member)
      registeredSessionIds.add(member)
      registeredDirectoryNames.add(memberDirectoryName)
      if (!sessionDirectories.has(memberDirectoryName)) dangling.push(member)
    }
  }
  const orphan = [...sessionDirectories].filter(
    (directory) =>
      !directory.startsWith('.') &&
      !directory.startsWith('placeholder-session-') &&
      directory !== 'bridge-probe' &&
      !registeredDirectoryNames.has(directory)
  )
  if (!sessionDirectories.has(sessionDirectoryName))
    return {
      kind: 'void',
      cause: 'artifact-collection-failed',
      detail: `session-dir-missing: ${sessionId}`,
      evidence: { detector: 'session-dir-missing', sessionId },
    }
  if (!registeredSessionIds.has(sessionId))
    return {
      kind: 'void',
      cause: 'environment-drift',
      detail: `orphan-session-dir: ${sessionId}`,
      evidence: { detector: 'orphan-session-dir', sessionId },
    }
  if (dangling.length > 0)
    return {
      kind: 'void',
      cause: 'environment-drift',
      detail: `dangling-registry-member: ${dangling.length}`,
      evidence: {
        detector: 'dangling-registry-member',
        sessionId,
        dangling: dangling.slice(0, 20),
      },
    }
  return {
    kind: 'pass',
    credit: 1,
    evidence: {
      sessionId,
      manifest: 'valid',
      registry: 'consistent',
      informationalOrphanSessionDirectories: orphan.slice(0, 20),
    },
  }
}

export function createDesktopVerifierRegistry(): VerifierRegistry {
  const registry = new VerifierRegistry()
  registry.register('desktop-ground-truth', desktopGroundTruthVerifier)
  registry.register('desktop-storage-integrity', desktopStorageIntegrityVerifier)
  return registry
}
