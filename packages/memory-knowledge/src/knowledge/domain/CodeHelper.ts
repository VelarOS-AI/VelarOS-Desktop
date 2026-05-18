/**
 * KnowledgeCodeHelper
 *
 * Lightweight code analysis utilities for the knowledge indexing pipeline.
 * These are standalone helpers (no workspace kernel dependency) since the
 * knowledge store scans files directly during indexing.
 *
 * Note: This is intentionally separate from the workspace kernel's adapter
 * system. The knowledge pipeline needs to batch-scan many files synchronously;
 * the kernel's async adapter pipeline is optimised for interactive edits.
 */

import { dirname, join, relative, resolve } from 'node:path'

import type { WorkspaceCodeSymbol } from '@velaros/core/types'

// ---------------------------------------------------------------------------
// Constants
// ---------------------------------------------------------------------------

const CODE_EXTENSIONS = new Set([
  'ts', 'tsx', 'js', 'jsx', 'mts', 'cts', 'mjs', 'cjs',
  'py', 'go', 'rs', 'java', 'c', 'cpp', 'h', 'hpp',
  'cs', 'rb', 'php', 'swift', 'kt',
])

// ---------------------------------------------------------------------------
// Binary detection
// ---------------------------------------------------------------------------

/** Returns true if the buffer is likely a text file (no null bytes in first 512 bytes). */
export function isLikelyTextFile(buffer: Buffer): boolean {
  const sample = buffer.subarray(0, Math.min(512, buffer.length))
  for (let i = 0; i < sample.length; i++) {
    if (sample[i] === 0) return false
  }
  return true
}

// ---------------------------------------------------------------------------
// Code file detection
// ---------------------------------------------------------------------------

export function getCodeExtensions(filter?: string[]): string[] {
  if (filter && !filter.isEmpty) return filter.filter((e) => CODE_EXTENSIONS.has(e))
  return [...CODE_EXTENSIONS]
}

export function isCodeFile(filePath: string): boolean {
  const ext = filePath.split('.').pop()?.toLowerCase() ?? ''
  return CODE_EXTENSIONS.has(ext)
}

// ---------------------------------------------------------------------------
// Symbol extraction (regex-based, good enough for indexing)
// ---------------------------------------------------------------------------

const SYMBOL_PATTERNS: Array<{ pattern: RegExp; kind: WorkspaceCodeSymbol['kind'] }> = [
  { pattern: /^(?:export\s+)?(?:async\s+)?function\s+(\w+)/m, kind: 'function' },
  { pattern: /^(?:export\s+)?(?:abstract\s+)?class\s+(\w+)/m, kind: 'class' },
  { pattern: /^(?:export\s+)?interface\s+(\w+)/m, kind: 'interface' },
  { pattern: /^(?:export\s+)?type\s+(\w+)\s*[=<]/m, kind: 'type' },
  { pattern: /^(?:export\s+)?enum\s+(\w+)/m, kind: 'enum' },
  { pattern: /^(?:export\s+)?(?:const|let|var)\s+(\w+)/m, kind: 'variable' },
]

export function extractSymbols(filePath: string, content: string): WorkspaceCodeSymbol[] {
  const ext = filePath.split('.').pop()?.toLowerCase() ?? ''
  if (!CODE_EXTENSIONS.has(ext)) return []

  const symbols: WorkspaceCodeSymbol[] = []
  const lines = content.split('\n')

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    for (const { pattern, kind } of SYMBOL_PATTERNS) {
      const m = line.match(pattern)
      if (m?.[1]) {
        symbols.push({
          name: m[1],
          kind,
          path: filePath,
          line: i + 1,
          column: line.indexOf(m[1]) + 1,
          exported: line.includes('export '),
        })
      }
    }
  }
  return symbols
}

// ---------------------------------------------------------------------------
// Import extraction
// ---------------------------------------------------------------------------

interface ImportRecord {
  specifier: string
  path: string
  isRelative: boolean
}

const IMPORT_PATTERNS = [
  /^import\s+(?:type\s+)?(?:[\w*{},\s]+\s+from\s+)?['"]([^'"]+)['"]/m,
  /^(?:const|let|var)\s+\w+\s*=\s*require\(['"]([^'"]+)['"]\)/m,
  /^export\s+(?:[\w*{},\s]+\s+from\s+)?['"]([^'"]+)['"]/m,
]

export function extractImports(filePath: string, content: string): ImportRecord[] {
  const results: ImportRecord[] = []
  const lines = content.split('\n')
  for (const line of lines) {
    for (const pattern of IMPORT_PATTERNS) {
      const m = line.match(pattern)
      if (m?.[1]) {
        const specifier = m[1]
        results.push({
          specifier,
          path: filePath,
          isRelative: specifier.startsWith('.'),
        })
      }
    }
  }
  return results
}

/** Resolve relative import specifiers to candidate absolute paths. */
export function createImportTargetCandidates(
  specifier: string,
  importerPath: string,
  workspaceRoot: string,
): string[] {
  if (!specifier.startsWith('.')) return []
  const base = resolve(dirname(importerPath), specifier)
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
    join(base, 'index.js'),
  ]
  return candidates.map((c) => relative(workspaceRoot, c))
}

// ---------------------------------------------------------------------------
// Path scoring
// ---------------------------------------------------------------------------

export function scorePathMatch(filePath: string, hints: string[]): number {
  if (hints.isEmpty) return 0
  const lower = filePath.toLowerCase()
  let score = 0
  for (const hint of hints) {
    const h = hint.toLowerCase()
    if (lower === h) { score += 10; continue }
    if (lower.endsWith(h) || lower.includes(h)) { score += 3; continue }
    if (lower.includes(h.split('/').pop() ?? h)) score += 1
  }
  return score
}
