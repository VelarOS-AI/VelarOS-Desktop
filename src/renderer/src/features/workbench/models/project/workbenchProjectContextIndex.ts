import type { WorkbenchDirectoryEntry } from '@shared/types'
import { fileLanguage } from '@/features/workbench/models/shared/workbenchUtils'

export interface WorkbenchOpenFileSnapshot {
  path: string
  content: string
  language: string
}

export interface WorkbenchProjectContextFile {
  path: string
  name: string
  language: string
}

export interface WorkbenchProjectContextSymbol {
  label: string
  path: string
  language: string
  count: number
}

export interface WorkbenchProjectContextIndex {
  files: WorkbenchProjectContextFile[]
  symbols: WorkbenchProjectContextSymbol[]
  loadedDirectoryCount: number
  indexedFileCount: number
}

const SYMBOL_PATTERN = /[A-Za-z_$][\w$]*/g
const MAX_CONTEXT_FILES = 800
const MAX_SYMBOLS_PER_FILE = 120
const MAX_CONTEXT_SYMBOLS = 400

function uniqueSortedFiles(files: WorkbenchProjectContextFile[]): WorkbenchProjectContextFile[] {
  const byPath = new Map<string, WorkbenchProjectContextFile>()

  for (const file of files) {
    if (!byPath.has(file.path)) {
      byPath.set(file.path, file)
    }
  }

  return [...byPath.values()]
    .sort((left, right) => left.path.localeCompare(right.path))
    .slice(0, MAX_CONTEXT_FILES)
}

function buildFileContextFromTree(
  childrenByPath: Map<string, WorkbenchDirectoryEntry[]>
): WorkbenchProjectContextFile[] {
  const files: WorkbenchProjectContextFile[] = []

  for (const entries of childrenByPath.values()) {
    for (const entry of entries) {
      if (entry.type !== 'file') {
        continue
      }

      files.push({
        path: entry.path,
        name: entry.name,
        language: fileLanguage(entry.path),
      })
    }
  }

  return uniqueSortedFiles(files)
}

function extractSymbolsFromOpenFile(file: WorkbenchOpenFileSnapshot): WorkbenchProjectContextSymbol[] {
  const counts = new Map<string, number>()

  for (const match of file.content.matchAll(SYMBOL_PATTERN)) {
    const label = match[0]
    if (label.length < 2) {
      continue
    }

    counts.set(label, (counts.get(label) ?? 0) + 1)
  }

  return [...counts.entries()]
    .sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))
    .slice(0, MAX_SYMBOLS_PER_FILE)
    .map(([label, count]) => ({
      label,
      path: file.path,
      language: file.language,
      count,
    }))
}

function uniqueSortedSymbols(
  symbols: WorkbenchProjectContextSymbol[]
): WorkbenchProjectContextSymbol[] {
  const bySymbol = new Map<string, WorkbenchProjectContextSymbol>()

  for (const symbol of symbols) {
    const key = `${symbol.path}:${symbol.label}`
    const current = bySymbol.get(key)
    if (!current || symbol.count >= current.count) {
      bySymbol.set(key, symbol)
    }
  }

  return [...bySymbol.values()]
    .sort((left, right) => right.count - left.count || left.label.localeCompare(right.label))
    .slice(0, MAX_CONTEXT_SYMBOLS)
}

export function buildWorkbenchProjectContextIndex({
  childrenByPath,
  openFiles,
  indexedFiles = [],
}: {
  childrenByPath: Map<string, WorkbenchDirectoryEntry[]>
  openFiles: WorkbenchOpenFileSnapshot[]
  indexedFiles?: WorkbenchOpenFileSnapshot[]
}): WorkbenchProjectContextIndex {
  const fileContexts = [
    ...buildFileContextFromTree(childrenByPath),
    ...indexedFiles.map((file) => ({
      path: file.path,
      name: file.path.split('/').at(-1) ?? file.path,
      language: file.language,
    })),
  ]
  const textFiles = [...indexedFiles, ...openFiles]

  return {
    files: uniqueSortedFiles(fileContexts),
    symbols: uniqueSortedSymbols(textFiles.flatMap(extractSymbolsFromOpenFile)),
    loadedDirectoryCount: childrenByPath.size,
    indexedFileCount: indexedFiles.length,
  }
}
