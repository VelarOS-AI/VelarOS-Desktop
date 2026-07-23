import { lstat, open } from 'node:fs/promises'
import { dirname, isAbsolute, join, normalize, relative, sep } from 'node:path'

import { isArray,isBlank, isEmpty, isPlainObject, isString } from '@velaros/core'

const LocalInstructionFileNames = [
  'AGENTS.md',
  'REASONIX.md',
  'CLAUDE.md',
  'CONTEXT.md',
  'AGENTS.local.md',
  'REASONIX.local.md',
  'CLAUDE.local.md',
  'CONTEXT.local.md',
] as const
const LocalInstructionMaxFileChars = 6_000
const LocalInstructionMaxTotalChars = 12_000
const MaxUtf8BytesPerChar = 4
const MaxLocalInstructionImportDepth = 5

export interface KernelLocalInstruction {
  path: string
  appliesTo: string[]
  content: string
  truncated?: boolean
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return isPlainObject(value)
}

function readStringField(record: LooseOptional<Record<string, unknown>>, key: string): Nullable<string> {
  const value = record?.[key]
  return isString(value) && !isBlank(value.trim()) ? value : null
}

function normalizeWorkspaceRelativePath(value: string): string {
  return normalize(value).split(sep).join('/')
}

function isSafeWorkspaceRelativePath(value: string): boolean {
  const normalized = normalizeWorkspaceRelativePath(value)
  return (
    !isBlank(normalized) &&
    normalized !== '.' &&
    !isAbsolute(normalized) &&
    !normalized.startsWith('../') &&
    !normalized.includes('/../')
  )
}

function isPathInsideRoot(rootPath: string, candidatePath: string): boolean {
  const rel = relative(rootPath, candidatePath)
  return isEmpty(rel) || (!rel.startsWith('..') && !isAbsolute(rel))
}

function readWorkspaceReadFilePaths(result: unknown): string[] {
  const record = isRecord(result) ? result : null
  if (!record || !isString(record.rootPath)) return []

  const files = record.files
  if (!isArray(files)) return []

  return files.flatMap((file) => {
    if (!isRecord(file)) return []

    const snapshot = isRecord(file.snapshot) ? file.snapshot : null
    const path = readStringField(snapshot, 'path')
    if (!path) return []

    const normalized = normalizeWorkspaceRelativePath(path)
    return isSafeWorkspaceRelativePath(normalized) ? [normalized] : []
  })
}

function collectLocalInstructionCandidates(filePaths: string[]): Map<string, Set<string>> {
  const candidates = new Map<string, Set<string>>()

  for (const filePath of filePaths) {
    let currentDir = normalizeWorkspaceRelativePath(dirname(filePath))
    while (currentDir && currentDir !== '.') {
      for (const fileName of LocalInstructionFileNames) {
        const instructionPath = normalizeWorkspaceRelativePath(`${currentDir}/${fileName}`)
        if (instructionPath === filePath) continue

        let appliesTo = candidates.get(instructionPath)
        if (!appliesTo) {
          appliesTo = new Set<string>()
          candidates.set(instructionPath, appliesTo)
        }
        appliesTo.add(filePath)
      }
      currentDir = normalizeWorkspaceRelativePath(dirname(currentDir))
    }
  }

  return candidates
}

async function readLocalInstructionFile(input: {
  rootPath: string
  relativePath: string
  appliesTo: string[]
  maxChars: number
}): Promise<Nullable<KernelLocalInstruction>> {
  if (!isSafeWorkspaceRelativePath(input.relativePath) || input.maxChars <= 0) return null

  const absolutePath = join(input.rootPath, input.relativePath)
  if (!isPathInsideRoot(input.rootPath, absolutePath)) return null

  const stats = await lstat(absolutePath).catch(() => null)
  if (!stats?.isFile() || stats.isSymbolicLink()) return null

  const preview = await readLocalInstructionPreview(absolutePath, input.maxChars, stats.size)
  if (!preview) return null

  const expanded = await expandLocalInstructionImports({
    rootPath: input.rootPath,
    sourceRelativePath: input.relativePath,
    content: preview.content,
    maxChars: input.maxChars,
    depth: 0,
    seen: new Set([input.relativePath]),
  })
  const normalized = expanded.content.replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim()
  if (isBlank(normalized)) return null

  const content =
    normalized.length > input.maxChars ? normalized.slice(0, input.maxChars).trimEnd() : normalized
  if (isBlank(content)) return null

  return {
    path: input.relativePath,
    appliesTo: input.appliesTo,
    content,
    ...(preview.truncated || expanded.truncated || normalized.length > input.maxChars
      ? { truncated: true }
      : {}),
  }
}

async function readLocalInstructionPreview(
  absolutePath: string,
  maxChars: number,
  size: number
): Promise<Nullable<{ content: string; truncated: boolean }>> {
  const maxBytes = Math.max(1, maxChars * MaxUtf8BytesPerChar)
  const handle = await open(absolutePath, 'r').catch(() => null)
  if (!handle) return null

  try {
    const buffer = Buffer.alloc(maxBytes + 1)
    const { bytesRead } = await handle.read(buffer, 0, maxBytes + 1, 0)
    return {
      content: buffer.subarray(0, Math.min(bytesRead, maxBytes)).toString('utf8'),
      truncated: bytesRead > maxBytes || size > maxBytes,
    }
  } finally {
    await handle.close()
  }
}

function readLocalInstructionImportTarget(line: string): Nullable<string> {
  const trimmed = line.trim()
  if (!trimmed.startsWith('@') || trimmed.length === 1) return null
  if (/\s/.test(trimmed)) return null

  const target = trimmed.slice(1)
  if (!target.includes('/') && !target.includes('\\') && !target.includes('.')) return null
  return target
}

function resolveLocalInstructionImportPath(
  sourceRelativePath: string,
  target: string
): Nullable<string> {
  if (target.startsWith('~') || isAbsolute(target)) return null

  const sourceDir = dirname(sourceRelativePath)
  const next = normalizeWorkspaceRelativePath(
    sourceDir === '.' ? target : join(sourceDir, target)
  )
  return isSafeWorkspaceRelativePath(next) ? next : null
}

async function expandLocalInstructionImports(input: {
  rootPath: string
  sourceRelativePath: string
  content: string
  maxChars: number
  depth: number
  seen: Set<string>
}): Promise<{ content: string; truncated: boolean }> {
  if (input.depth >= MaxLocalInstructionImportDepth) return { content: input.content, truncated: false }

  const lines = input.content.split('\n')
  let truncated = false
  const expanded = await Promise.all(
    lines.map(async (line) => {
      const importTarget = readLocalInstructionImportTarget(line)
      if (!importTarget) return line

      const relativePath = resolveLocalInstructionImportPath(
        input.sourceRelativePath,
        importTarget
      )
      if (!relativePath) return line
      if (input.seen.has(relativePath)) return `${line}  <!-- skipped: import cycle -->`

      const absolutePath = join(input.rootPath, relativePath)
      if (!isPathInsideRoot(input.rootPath, absolutePath)) return line
      const stats = await lstat(absolutePath).catch(() => null)
      if (!stats?.isFile() || stats.isSymbolicLink()) return line

      const preview = await readLocalInstructionPreview(
        absolutePath,
        input.maxChars,
        stats.size
      )
      if (!preview) return line

      input.seen.add(relativePath)
      const nested = await expandLocalInstructionImports({
        rootPath: input.rootPath,
        sourceRelativePath: relativePath,
        content: preview.content,
        maxChars: input.maxChars,
        depth: input.depth + 1,
        seen: input.seen,
      })
      input.seen.delete(relativePath)
      truncated ||= preview.truncated || nested.truncated
      return nested.content
    })
  )

  return {
    content: expanded.join('\n'),
    truncated,
  }
}

async function collectWorkspaceReadLocalInstructions(
  result: unknown,
  claimedPaths: ReadonlySet<string> = new Set()
): Promise<KernelLocalInstruction[]> {
  const record = isRecord(result) ? result : null
  const rootPath = readStringField(record, 'rootPath')
  if (!rootPath) return []

  const filePaths = readWorkspaceReadFilePaths(result)
  if (isEmpty(filePaths)) return []

  const candidates = collectLocalInstructionCandidates(filePaths)
  const instructions: KernelLocalInstruction[] = []
  let remainingChars = LocalInstructionMaxTotalChars

  for (const [relativePath, appliesTo] of candidates) {
    if (claimedPaths.has(relativePath)) continue

    const maxChars = Math.min(LocalInstructionMaxFileChars, remainingChars)
    const instruction = await readLocalInstructionFile({
      rootPath,
      relativePath,
      appliesTo: [...appliesTo],
      maxChars,
    })
    if (!instruction) continue

    instructions.push(instruction)
    remainingChars -= instruction.content.length
    if (remainingChars <= 0) break
  }

  return instructions
}

export { collectWorkspaceReadLocalInstructions }
