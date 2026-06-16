import { lstat, readdir, realpath, stat } from 'node:fs/promises'
import { join, relative } from 'node:path'

import { AppError } from '@velaros/core/error'

import { resolveSystemPathInput } from './Filesystem.js'

export interface AtomicListDirInput {
  path: string
  recursive?: boolean
  maxDepth?: number
  limit: number
}

export interface AtomicListDirEntry {
  path: string
  type: 'file' | 'directory' | 'symlink'
}

export interface AtomicListDirResult {
  rootPath: string
  count: number
  truncated: boolean
  entries: AtomicListDirEntry[]
}

async function collectEntries(
  rootPath: string,
  currentPath: string,
  depth: number,
  maxDepth: number,
  recursive: boolean,
  limit: number,
  entries: AtomicListDirEntry[]
): Promise<boolean> {
  if (entries.length >= limit) return true

  let names: string[]
  try {
    names = await readdir(currentPath)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') {
      throw new AppError('NOT_FOUND', `Directory not found: ${currentPath}`)
    }
    if (code === 'EACCES') {
      throw new AppError('PERMISSION', `Permission denied listing directory: ${currentPath}`)
    }
    throw err
  }

  names.sort((a, b) => a.localeCompare(b))

  for (const name of names) {
    if (entries.length >= limit) return true

    const absolutePath = join(currentPath, name)
    let entryType: AtomicListDirEntry['type']
    try {
      const stats = await lstat(absolutePath)
      entryType = stats.isSymbolicLink() ? 'symlink' : stats.isDirectory() ? 'directory' : 'file'
    } catch {
      continue
    }

    entries.push({
      path: relative(rootPath, absolutePath) || '.',
      type: entryType,
    })

    if (recursive && entryType === 'directory' && depth < maxDepth) {
      const truncated = await collectEntries(
        rootPath,
        absolutePath,
        depth + 1,
        maxDepth,
        recursive,
        limit,
        entries
      )
      if (truncated) return true
    }
  }

  return entries.length >= limit
}

export async function executeAtomicListDir(input: AtomicListDirInput): Promise<AtomicListDirResult> {
  const requestedRootPath = resolveSystemPathInput(input.path)
  const stats = await stat(requestedRootPath).catch(() => null)
  if (!stats) {
    throw new AppError('NOT_FOUND', `Directory not found: ${requestedRootPath}`)
  }
  if (!stats.isDirectory()) {
    throw new AppError('VALIDATION', `Path is not a directory: ${requestedRootPath}`)
  }

  const rootPath = await realpath(requestedRootPath).catch(() => requestedRootPath)
  const entries: AtomicListDirEntry[] = []
  const maxDepth = input.maxDepth ?? (input.recursive ? 4 : 0)
  const truncated = await collectEntries(
    rootPath,
    rootPath,
    0,
    maxDepth,
    !!input.recursive,
    input.limit,
    entries
  )

  return {
    rootPath,
    count: entries.length,
    truncated,
    entries,
  }
}
