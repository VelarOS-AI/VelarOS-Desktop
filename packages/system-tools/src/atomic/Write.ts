import { mkdir, readFile, stat, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'

import { AppError } from '@velaros/core/error'

import type { ToolContext } from '../Types.js'

import { resolveSystemPathInput } from './Filesystem.js'
import { assertAtomicWritePathOutsideActiveWorkspace } from './WorkspaceBoundary.js'

export interface AtomicWriteInput {
  path: string
  content: string
  overwrite?: boolean
  maxBytes?: number
}

export interface AtomicWriteResult {
  path: string
  bytes: number
  created: boolean
  changed: boolean
}

export async function executeAtomicWrite(
  input: AtomicWriteInput,
  ctx: ToolContext
): Promise<AtomicWriteResult> {
  assertAtomicWritePathOutsideActiveWorkspace(input.path, ctx)
  const resolvedPath = resolveSystemPathInput(input.path)
  const maxBytes = input.maxBytes ?? 1_000_000
  const contentBytes = Buffer.byteLength(input.content, 'utf-8')

  if (contentBytes > maxBytes) {
    throw new AppError(
      'VALIDATION',
      `Content is too large for atomic_write: ${contentBytes} bytes > ${maxBytes} bytes`
    )
  }

  if (input.content.includes('\0')) {
    throw new AppError('VALIDATION', 'Content appears to contain binary data and cannot be written as text.')
  }

  const existing = await stat(resolvedPath).catch(() => null)
  if (existing?.isDirectory()) {
    throw new AppError('VALIDATION', `Path is a directory, not a file: ${resolvedPath}`)
  }

  const created = !existing
  if (existing && !input.overwrite) {
    throw new AppError('VALIDATION', `File already exists: ${resolvedPath}; set overwrite=true to replace.`)
  }

  const previousContent =
    existing && existing.isFile() ? await readFile(resolvedPath, 'utf-8').catch(() => null) : null

  await mkdir(dirname(resolvedPath), { recursive: true })
  try {
    await writeFile(resolvedPath, input.content, 'utf-8')
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'EACCES') {
      throw new AppError('PERMISSION', `Permission denied writing file: ${resolvedPath}`)
    }
    throw err
  }

  return {
    path: resolvedPath,
    bytes: contentBytes,
    created,
    changed: created || previousContent !== input.content,
  }
}
