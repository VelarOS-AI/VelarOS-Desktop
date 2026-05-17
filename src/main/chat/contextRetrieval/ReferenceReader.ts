import { lstat, open } from 'node:fs/promises'
import { basename } from 'node:path'

import {
  ArtifactPreviewChars,
  LogReadHeadRatio,
  MaxReferencedArtifacts,
  MaxReferencedLogs,
} from './Limits'
import {
  type ArtifactManifestSnippet,
  inferArtifactType,
  isInternalArtifactPath,
  isInternalCommandLogPath,
  isTextArtifactPath,
  type LogReadSnippet,
  type ReferencedArtifactPath,
  type ReferencedLogPath,
} from './References'
import { truncate } from './Text'

function isBinaryBuffer(buffer: Buffer): boolean {
  const checkLength = Math.min(buffer.length, 8192)
  for (let index = 0; index < checkLength; index += 1) {
    if (buffer[index] === 0) {
      return true
    }
  }
  return false
}

class ContextRetrievalReferenceReader {
  public async readReferencedLogs(
    references: ReferencedLogPath[],
    totalBudgetChars: number
  ): Promise<LogReadSnippet[]> {
    if (references.isEmpty) {
      return []
    }

    const perLogBudget = Math.max(
      800,
      Math.floor(totalBudgetChars / Math.min(references.length, MaxReferencedLogs))
    )
    const snippets: LogReadSnippet[] = []

    for (const reference of references.slice(0, MaxReferencedLogs)) {
      snippets.push(await this.readReferencedLog(reference, perLogBudget))
    }

    return snippets
  }

  public async readReferencedArtifactManifests(
    references: ReferencedArtifactPath[]
  ): Promise<ArtifactManifestSnippet[]> {
    const snippets: ArtifactManifestSnippet[] = []

    for (const reference of references.slice(0, MaxReferencedArtifacts)) {
      snippets.push(await this.readReferencedArtifactManifest(reference))
    }

    return snippets
  }

  public formatLogSnippets(snippets: LogReadSnippet[]): string {
    return snippets
      .map((snippet, index) => {
        const header = [
          `#${index + 1}`,
          `path: ${snippet.path}`,
          `source: ${snippet.source}`,
          `size: ${snippet.size ?? 'unknown'}`,
          `truncated: ${snippet.truncated}`,
          snippet.warning ? `warning: ${snippet.warning}` : null,
        ]
          .filter((item): item is string => Boolean(item))
          .join('\n')
        const body = snippet.content ? `content:\n${snippet.content}` : 'content: <unavailable>'
        return `${header}\n${body}`
      })
      .join('\n---\n')
  }

  public formatArtifactManifests(snippets: ArtifactManifestSnippet[]): string {
    return snippets
      .map((snippet, index) => {
        const header = [
          `#${index + 1}`,
          `path: ${snippet.path}`,
          `source: ${snippet.source}`,
          `type: ${snippet.type}`,
          `filename: ${snippet.filename}`,
          `size: ${snippet.size ?? 'unknown'}`,
          snippet.warning ? `warning: ${snippet.warning}` : null,
        ]
          .filter((item): item is string => Boolean(item))
          .join('\n')
        const preview = snippet.preview ? `preview:\n${snippet.preview}` : 'preview: <not included>'
        return `${header}\n${preview}`
      })
      .join('\n---\n')
  }

  private async readReferencedLog(
    reference: ReferencedLogPath,
    maxChars: number
  ): Promise<LogReadSnippet> {
    if (!isInternalCommandLogPath(reference.path)) {
      return {
        ...reference,
        content: null,
        size: null,
        truncated: false,
        warning: 'Skipped non-internal log path.',
      }
    }

    const stats = await lstat(reference.path).catch(() => null)
    if (!stats) {
      return {
        ...reference,
        content: null,
        size: null,
        truncated: false,
        warning: 'Referenced log file no longer exists.',
      }
    }

    if (!stats.isFile() || stats.isSymbolicLink()) {
      return {
        ...reference,
        content: null,
        size: stats.size,
        truncated: false,
        warning: 'Referenced log is not a regular file.',
      }
    }

    const handle = await open(reference.path, 'r').catch(() => null)
    if (!handle) {
      return {
        ...reference,
        content: null,
        size: stats.size,
        truncated: false,
        warning: 'Referenced log could not be opened.',
      }
    }

    try {
      const maxBytes = Math.max(maxChars * 4, 1)
      const truncated = stats.size > maxBytes
      const buffer = truncated
        ? await this.readHeadAndTail(handle, stats.size, maxBytes)
        : await this.readBytes(handle, stats.size, 0)

      if (isBinaryBuffer(buffer)) {
        return {
          ...reference,
          content: null,
          size: stats.size,
          truncated,
          warning: 'Referenced log appears to be binary.',
        }
      }

      return {
        ...reference,
        content: truncate(buffer.toString('utf-8'), maxChars),
        size: stats.size,
        truncated,
        warning: null,
      }
    } finally {
      await handle.close().catch(() => null)
    }
  }

  private async readReferencedArtifactManifest(
    reference: ReferencedArtifactPath
  ): Promise<ArtifactManifestSnippet> {
    const filename = basename(reference.path)
    const type = inferArtifactType(reference.path)

    if (!isInternalArtifactPath(reference.path)) {
      return {
        ...reference,
        filename,
        type,
        size: null,
        preview: null,
        warning: 'Skipped non-internal artifact path.',
      }
    }

    const stats = await lstat(reference.path).catch(() => null)
    if (!stats) {
      return {
        ...reference,
        filename,
        type,
        size: null,
        preview: null,
        warning: 'Referenced artifact no longer exists.',
      }
    }

    if (!stats.isFile() || stats.isSymbolicLink()) {
      return {
        ...reference,
        filename,
        type,
        size: stats.size,
        preview: null,
        warning: 'Referenced artifact is not a regular file.',
      }
    }

    if (!isTextArtifactPath(reference.path)) {
      return {
        ...reference,
        filename,
        type,
        size: stats.size,
        preview: null,
        warning: null,
      }
    }

    const handle = await open(reference.path, 'r').catch(() => null)
    if (!handle) {
      return {
        ...reference,
        filename,
        type,
        size: stats.size,
        preview: null,
        warning: 'Referenced artifact could not be opened.',
      }
    }

    try {
      const buffer = await this.readBytes(
        handle,
        Math.min(stats.size, ArtifactPreviewChars * 4),
        0
      )

      if (isBinaryBuffer(buffer)) {
        return {
          ...reference,
          filename,
          type,
          size: stats.size,
          preview: null,
          warning: 'Referenced artifact appears to be binary.',
        }
      }

      return {
        ...reference,
        filename,
        type,
        size: stats.size,
        preview: truncate(buffer.toString('utf-8'), ArtifactPreviewChars),
        warning: null,
      }
    } finally {
      await handle.close().catch(() => null)
    }
  }

  private async readHeadAndTail(
    handle: Awaited<ReturnType<typeof open>>,
    fileSize: number,
    maxBytes: number
  ): Promise<Buffer> {
    const headBytes = Math.max(1, Math.floor(maxBytes * LogReadHeadRatio))
    const tailBytes = Math.max(1, maxBytes - headBytes)
    const head = await this.readBytes(handle, headBytes, 0)
    const tailStart = Math.max(fileSize - tailBytes, headBytes)
    const tail = await this.readBytes(handle, Math.max(fileSize - tailStart, 0), tailStart)
    const marker = Buffer.from(
      `\n... omitted ${Math.max(fileSize - head.length - tail.length, 0)} bytes ...\n`
    )
    return Buffer.concat([head, marker, tail])
  }

  private async readBytes(
    handle: Awaited<ReturnType<typeof open>>,
    bytesToRead: number,
    position: number
  ): Promise<Buffer> {
    if (bytesToRead <= 0) {
      return Buffer.alloc(0)
    }

    const buffer = Buffer.alloc(bytesToRead)
    const { bytesRead } = await handle.read(buffer, 0, bytesToRead, position)
    return buffer.subarray(0, bytesRead)
  }
}

export { ContextRetrievalReferenceReader }
