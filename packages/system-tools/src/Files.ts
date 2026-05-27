import { readFile, writeFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { isAbsolute, resolve } from 'node:path'

import { z } from 'zod'

import { AppError } from '@velaros/core/error'
import { platformCompatibility } from '@velaros/core/utils/PlatformCompatibilityHelper'
import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'
import {
  optionalReadEndLine,
  optionalReadMaxChars,
  optionalReadStartLine,
  refineBoundedReadInput,
} from '@velaros/core/utils/ToolInputBounds'

import type { VelaTool } from './Types'

export function resolveSystemPathInput(path: string): string {
  const normalizedPath = platformCompatibility.normalizeUserPathInput(path, homedir())
  return isAbsolute(normalizedPath) ? resolve(normalizedPath) : resolve(homedir(), normalizedPath)
}

export async function readSystemTextFileBuffer(resolvedPath: string): Promise<Buffer> {
  let contentBuffer: Buffer
  try {
    contentBuffer = await readFile(resolvedPath)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code === 'ENOENT') {
      throw new AppError('NOT_FOUND', `File not found: ${resolvedPath}`)
    }
    if (code === 'EACCES') {
      throw new AppError('PERMISSION', `Permission denied reading file: ${resolvedPath}`)
    }
    if (code === 'EISDIR') {
      throw new AppError('VALIDATION', `Path is a directory, not a file: ${resolvedPath}`)
    }
    throw err
  }

  if (isBinaryBuffer(contentBuffer)) {
    throw new AppError(
      'VALIDATION',
      `File appears to be binary and cannot be read as text: ${resolvedPath}`
    )
  }

  return contentBuffer
}

export function countOccurrences(value: string, needle: string): number {
  let count = 0
  let index = 0

  while (true) {
    const foundIndex = value.indexOf(needle, index)
    if (foundIndex === -1) {
      return count
    }

    count += 1
    index = foundIndex + needle.length
  }
}

/** 简单二进制检测：前 8KB 内含有 NULL 字节则视为二进制。 */
export function isBinaryBuffer(buf: Buffer): boolean {
  const checkLength = Math.min(buf.length, 8192)
  for (let i = 0; i < checkLength; i++) {
    if (buf[i] === 0) return true
  }
  return false
}

/** 按字符上限裁剪行列表，优先保整行。 */
export function truncateToChars(
  lines: string[],
  maxChars: number
): { content: string; lineCount: number; firstLineTruncated: boolean } {
  const outputLines: string[] = []
  let usedChars = 0

  for (const line of lines) {
    const separatorChars = !outputLines.isEmpty ? 1 : 0
    const nextChars = usedChars + separatorChars + line.length

    if (nextChars > maxChars) {
      if (outputLines.isEmpty) {
        return { content: line.slice(0, maxChars), lineCount: 1, firstLineTruncated: true }
      }
      return {
        content: outputLines.join('\n'),
        lineCount: outputLines.length,
        firstLineTruncated: false,
      }
    }

    outputLines.push(line)
    usedChars = nextChars
  }

  return {
    content: outputLines.join('\n'),
    lineCount: outputLines.length,
    firstLineTruncated: false,
  }
}
