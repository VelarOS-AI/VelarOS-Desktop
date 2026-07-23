import { dirname, join, resolve } from 'node:path'

import { isArray, isFiniteNumber, isNotNull } from '@velaros/core'
import type {
  CodeEdge,
  CodeEdgeKind,
  CodeFileRecord,
  CodeIndexStats,
  CodeNode,
  CodeNodeKind,
  CodePendingFile,
  CodeSearchResult,
  CodeSymbol,
  CodeUsage,
} from '@velaros/core/types/codeIntelligence'
import { toPortableRelativePath } from '@velaros/core/utils/PathContainmentHelper'
import {
  asRecord,
  readBoolean,
  readNumber,
  readString,
  readStringArray,
} from '@velaros/core/utils/unknownJsonRecord'

function normalizeNodeKind(value: unknown): CodeNodeKind {
  const kind = readString(asRecord({ kind: value }), 'kind') ?? String(value ?? '')
  const allowed: CodeNodeKind[] = [
    'file',
    'function',
    'method',
    'class',
    'interface',
    'type',
    'enum',
    'variable',
    'property',
    'route',
    'module',
  ]
  return allowed.includes(kind as CodeNodeKind) ? (kind as CodeNodeKind) : 'other'
}

function _normalizeEdgeKind(value: unknown): CodeEdgeKind {
  const kind = readString(asRecord({ kind: value }), 'kind') ?? String(value ?? '')
  const allowed: CodeEdgeKind[] = ['calls', 'imports', 'extends', 'implements', 'references', 'contains']
  return allowed.includes(kind as CodeEdgeKind) ? (kind as CodeEdgeKind) : 'unknown'
}

export function normalizePortablePath(projectRoot: string, filePath: string): string {
  const trimmed = filePath.trim().replace(/\\/g, '/')
  if (!trimmed) return trimmed
  if (trimmed.startsWith(projectRoot)) return toPortableRelativePath(trimmed.slice(projectRoot.length).replace(/^\//, ''))
  return toPortableRelativePath(trimmed.replace(/^\.\//, ''))
}

export function parseCodeGraphNode(projectRoot: string, raw: unknown): Nullable<CodeNode> {
  const record = asRecord(raw)
  if (!record) return null

  const id = readString(record, 'id')
  const name = readString(record, 'name')
  const filePath = readString(record, 'filePath')
  if (!id || !name || !filePath) return null

  const startLine = readNumber(record, 'startLine') ?? 1
  const endLine = readNumber(record, 'endLine') ?? startLine
  const startColumn = readNumber(record, 'startColumn') ?? 1
  const endColumn = readNumber(record, 'endColumn') ?? 1

  return {
    id,
    kind: normalizeNodeKind(record.kind),
    name,
    qualifiedName: readString(record, 'qualifiedName') ?? name,
    filePath: normalizePortablePath(projectRoot, filePath),
    language: readString(record, 'language') ?? 'unknown',
    range: {
      startLine,
      startColumn,
      endLine,
      endColumn,
    },
    signature: readString(record, 'signature'),
    isExported: !!readBoolean(record, 'isExported'),
    backendMetadata: { raw: record },
  }
}

export function parseCodeGraphSearchResults(projectRoot: string, raw: unknown): CodeSearchResult[] {
  if (!isArray(raw)) return []

  const results: CodeSearchResult[] = []
  for (const entry of raw) {
    const record = asRecord(entry)
    if (!record) {
      continue
    }
    const node = parseCodeGraphNode(projectRoot, record.node ?? record)
    if (!node) {
      continue
    }
    results.push({
      node,
      score: readNumber(record, 'score') ?? 0,
    })
  }
  return results
}

export function parseCodeGraphSymbols(projectRoot: string, nodes: CodeNode[]): CodeSymbol[] {
  return nodes.map((node) => ({
    name: node.name,
    kind: node.kind,
    path: node.filePath,
    line: node.range.startLine,
    column: node.range.startColumn,
    endLine: node.range.endLine,
    endColumn: node.range.endColumn,
    exported: node.isExported,
    nodeId: node.id,
    signature: node.signature,
  }))
}

export function parseCodeGraphStatus(projectRoot: string, raw: unknown): {
  stats: CodeIndexStats
  initialized: boolean
  backend: Nullable<string>
  journalMode: Nullable<string>
  pendingFiles: CodePendingFile[]
} {
  const record = asRecord(raw) ?? {}
  const pending = asRecord(record.pendingChanges)
  const pendingFiles: CodePendingFile[] = []
  const modified = readNumber(pending, 'modified') ?? 0
  if (modified > 0) {
    pendingFiles.push({ path: '*', ageMs: null })
  }

  const nodesByKind = asRecord(record.nodesByKind) ?? {}
  const nodesByKindOut: Record<string, number> = {}
  for (const [key, value] of Object.entries(nodesByKind)) {
    if (isFiniteNumber(value)) {
      nodesByKindOut[key] = value
    }
  }
  const fileCount = readNumber(record, 'fileCount') ?? 0
  const nodeCount = readNumber(record, 'nodeCount') ?? 0
  const edgeCount = readNumber(record, 'edgeCount') ?? 0
  const explicitInitialized = readBoolean(record, 'initialized')

  return {
    initialized: explicitInitialized ?? nodeCount > 0,
    backend: readString(record, 'backend'),
    journalMode: readString(record, 'journalMode'),
    pendingFiles,
    stats: {
      fileCount,
      nodeCount,
      edgeCount,
      nodesByKind: nodesByKindOut,
      languages: readStringArray(record, 'languages') ?? [],
      frameworks: [],
    },
  }
}

export function parseCodeGraphFiles(projectRoot: string, raw: unknown): CodeFileRecord[] {
  if (!isArray(raw)) return []

  return raw
    .map((entry) => {
      const record = asRecord(entry)
      if (!record) return null
      const path = readString(record, 'path')
      if (!path) return null
      return {
        path: normalizePortablePath(projectRoot, path),
        language: readString(record, 'language') ?? 'unknown',
        nodeCount: readNumber(record, 'nodeCount') ?? 0,
        size: readNumber(record, 'size') ?? 0,
      }
    })
    .filter((entry): entry is CodeFileRecord => isNotNull(entry))
}

function parseRelationUsages(
  projectRoot: string,
  raw: unknown,
  relationKey: 'callers' | 'callees'
): CodeUsage[] {
  const record = asRecord(raw)
  const relations = record?.[relationKey]
  if (!isArray(relations)) return []

  const usages: CodeUsage[] = []
  for (const entry of relations) {
    const node = parseCodeGraphNode(projectRoot, asRecord(entry)?.node ?? entry)
    if (!node) {
      continue
    }
    usages.push({ node, edgeKind: 'calls', depth: 1 })
  }
  return usages
}

export function parseCallersUsages(projectRoot: string, raw: unknown): CodeUsage[] {
  return parseRelationUsages(projectRoot, raw, 'callers')
}

export function parseCalleesUsages(projectRoot: string, raw: unknown): CodeUsage[] {
  return parseRelationUsages(projectRoot, raw, 'callees')
}

export function parseImpactAffected(projectRoot: string, raw: unknown): CodeNode[] {
  const record = asRecord(raw)
  const affected = record?.affected
  if (!isArray(affected)) return []

  const nodes: CodeNode[] = []
  for (const entry of affected) {
    const row = asRecord(entry)
    if (!row) {
      continue
    }
    const name = readString(row, 'name')
    const filePath = readString(row, 'filePath')
    if (!name || !filePath) {
      continue
    }
    const startLine = readNumber(row, 'startLine') ?? 1
    const node = parseCodeGraphNode(projectRoot, {
      id: `${readString(row, 'kind') ?? 'symbol'}:${name}:${filePath}`,
      kind: row.kind,
      name,
      qualifiedName: name,
      filePath,
      startLine,
      endLine: startLine,
      startColumn: 1,
      endColumn: 1,
    })
    if (node) {
      nodes.push(node)
    }
  }
  return nodes
}

const IMPORT_SPECIFIER_PATTERN =
  /^(?:import\s+(?:type\s+)?(?:[\w*{},\s]+\s+from\s+)?|export\s+(?:[\w*{},\s]+\s+from\s+)?|(?:const|let|var)\s+\w+\s*=\s*require\()\s*['"]([^'"]+)['"]/m

export function extractImportSpecifiers(content: string): string[] {
  const specs: string[] = []
  for (const line of content.split('\n')) {
    const match = line.match(IMPORT_SPECIFIER_PATTERN)
    if (match?.[1]) {
      specs.push(match[1])
    }
  }
  return specs
}

export function resolveImportToProjectPath(
  projectRoot: string,
  importerPath: string,
  specifier: string,
  indexedPaths: Set<string>
): Nullable<string> {
  if (!specifier.startsWith('.')) return null

  const absoluteImporter = resolve(projectRoot, importerPath)
  const base = resolve(dirname(absoluteImporter), specifier)
  const candidates = [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    `${base}.js`,
    `${base}.jsx`,
    `${base}.mjs`,
    `${base}.cjs`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
    join(base, 'index.js'),
  ]

  for (const candidate of candidates) {
    const relative = normalizePortablePath(projectRoot, candidate)
    if (indexedPaths.has(relative)) return relative
  }

  return null
}

export function inferFrameworkLabels(paths: string[]): string[] {
  const labels = new Set<string>()
  for (const path of paths) {
    const normalized = path.replace(/\\/g, '/').toLowerCase()
    if (normalized.includes('next.config') || normalized.includes('/app/') || normalized.includes('/pages/')) {
      labels.add('next')
    }
    if (normalized.includes('nuxt.config') || normalized.includes('/server/api/')) {
      labels.add('nuxt')
    }
    if (normalized.includes('electron') || normalized.includes('src/main/')) {
      labels.add('electron')
    }
    if (normalized.includes('express') || normalized.includes('/routes/')) {
      labels.add('express')
    }
    if (normalized.includes('fastify')) {
      labels.add('fastify')
    }
  }
  return [...labels]
}

export function emptyEdge(id: string, kind: CodeEdgeKind, from: string, to: string): CodeEdge {
  return { id, kind, fromNodeId: from, toNodeId: to }
}
