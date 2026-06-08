import { writeFile } from 'node:fs/promises'

import { AppError } from '@velaros/core/error'

import type { ToolContext } from '../Types.js'

import { countOccurrences, readSystemTextFileBuffer, resolveSystemPathInput } from './Filesystem.js'
import { assertAtomicWritePathOutsideActiveWorkspace } from './WorkspaceBoundary.js'

export interface AtomicEditInput {
  path: string
  oldText: string
  newText: string
  expectedReplacements?: number
  maxFileBytes?: number
}

export interface AtomicEditResult {
  path: string
  replacements: number
  beforeBytes: number
  afterBytes: number
  changed: boolean
}

export async function executeAtomicEdit(
  input: AtomicEditInput,
  ctx: ToolContext
): Promise<AtomicEditResult> {
  assertAtomicWritePathOutsideActiveWorkspace(input.path, ctx)
  const resolvedPath = resolveSystemPathInput(input.path)
  const contentBuffer = await readSystemTextFileBuffer(resolvedPath)
  const expectedReplacementCount = input.expectedReplacements ?? 1
  const maxEditableBytes = input.maxFileBytes ?? 500_000

  if (contentBuffer.byteLength > maxEditableBytes) {
    throw new AppError(
      'VALIDATION',
      `File is too large for atomic_edit: ${contentBuffer.byteLength} bytes > ${maxEditableBytes} bytes`
    )
  }

  const fullContent = contentBuffer.toString('utf-8')
  const replacements = countOccurrences(fullContent, input.oldText)
  if (replacements === 0) {
    throw new AppError('NOT_FOUND', `oldText was not found in file: ${resolvedPath}`)
  }
  if (replacements !== expectedReplacementCount) {
    throw new AppError(
      'VALIDATION',
      `Expected ${expectedReplacementCount} replacement(s), found ${replacements} in file: ${resolvedPath}`
    )
  }

  const updatedContent = fullContent.split(input.oldText).join(input.newText)
  try {
    await writeFile(resolvedPath, updatedContent, 'utf-8')
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'EACCES') {
      throw new AppError('PERMISSION', `Permission denied writing file: ${resolvedPath}`)
    }
    throw err
  }

  return {
    path: resolvedPath,
    replacements,
    beforeBytes: contentBuffer.byteLength,
    afterBytes: Buffer.byteLength(updatedContent, 'utf-8'),
    changed: updatedContent !== fullContent,
  }
}
