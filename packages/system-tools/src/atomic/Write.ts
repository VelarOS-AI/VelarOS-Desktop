import { mkdir, stat } from 'node:fs/promises'
import { dirname } from 'node:path'

import { AppError } from '@velaros/core/error'

import type { ToolContext } from '../Types.js'

import {
  encodeSystemTextContent,
  readSystemTextFile,
  resolveSystemPathInput,
  writeSystemFileAtomically,
} from './Filesystem.js'
import {
  assertAtomicWritePathOutsideActiveWorkspace,
  confirmSensitiveSystemMutation,
} from './WorkspaceBoundary.js'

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
  await confirmSensitiveSystemMutation(ctx, resolvedPath, 'write')
  const maxBytes = input.maxBytes ?? 1_000_000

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

  const existingTextFile = existing?.isFile()
    ? await readSystemTextFile(resolvedPath).catch(() => null)
    : null
  const outputBuffer = encodeSystemTextContent(
    input.content,
    existingTextFile?.encoding ?? 'utf8'
  )
  const contentBytes = outputBuffer.byteLength
  if (contentBytes > maxBytes) {
    throw new AppError(
      'VALIDATION',
      `Content is too large for write: ${contentBytes} bytes > ${maxBytes} bytes`
    )
  }

  await mkdir(dirname(resolvedPath), { recursive: true })
  await writeSystemFileAtomically(resolvedPath, outputBuffer)

  return {
    path: resolvedPath,
    bytes: contentBytes,
    created,
    changed: created || existingTextFile?.content !== input.content,
  }
}
