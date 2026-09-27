import { realpath, stat } from 'node:fs/promises'
import { basename } from 'node:path'

import type {
  SystemLocalAttachmentFileRequest,
  SystemLocalAttachmentFileResult,
  SystemLocalAttachmentFileWriteRequest,
  SystemLocalAttachmentFileWriteResult,
} from '@velaros/ipc'

import { textFileIo } from '@velaros-ai/core/text-files'
import { createKeyedSerialQueue } from '@velaros-ai/core/utils/KeyedSerialQueue'

import { userFacingError } from '@shared/errors/UserFacingError'

import {
  assertAttachmentVersion,
  AttachmentMaxBytes,
  describeAttachmentFailure,
  normalizeAttachmentPath,
} from '../../domain/rules/AttachmentsRules'

/** 本机附件读写、同文件串行保存与应用退出回执。 */
export interface AttachmentServiceApi {
  read(request: SystemLocalAttachmentFileRequest): Promise<SystemLocalAttachmentFileResult>
  write(
    request: SystemLocalAttachmentFileWriteRequest
  ): Promise<SystemLocalAttachmentFileWriteResult>
  close(): Promise<void>
}

export class AttachmentService implements AttachmentServiceApi {
  private readonly writes = createKeyedSerialQueue()
  private readonly active = new Set<Promise<unknown>>()
  private closing?: Promise<void>

  public read(request: SystemLocalAttachmentFileRequest): Promise<SystemLocalAttachmentFileResult> {
    return this.run(async () => {
      const path = normalizeAttachmentPath(request.path)
      const { bytes, stats } = await this.readSnapshot(path, request)
      return {
        path,
        name: request.name?.trim() || basename(path),
        mediaType: request.mediaType?.trim() || 'application/octet-stream',
        size: bytes.byteLength,
        lastModified: stats.mtimeMs,
        data: new Uint8Array(bytes),
      }
    })
  }

  public write(
    request: SystemLocalAttachmentFileWriteRequest
  ): Promise<SystemLocalAttachmentFileWriteResult> {
    return this.run(async () => {
      const path = normalizeAttachmentPath(request.path)
      const target = await realpath(path)
      return this.writes.run(target, async () => {
        if (Buffer.byteLength(request.content, 'utf8') > AttachmentMaxBytes)
          throw userFacingError('VALIDATION', '附件文件超过自动处理上限。', {
            key: 'errors.attachments.tooLarge',
          })
        const { bytes } = await this.readSnapshot(target, request)
        const content = Buffer.from(request.content, 'utf8')
        await textFileIo.writeBytes(target, content, { expected: { exists: true, bytes } })
        const next = await stat(target)
        return { path, size: next.size, lastModified: next.mtimeMs }
      })
    })
  }

  public close(): Promise<void> {
    if (!this.closing) this.closing = Promise.allSettled(this.active).then(() => undefined)
    return this.closing
  }

  private run<T>(operation: () => Promise<T>): Promise<T> {
    if (this.closing)
      return Promise.reject(
        userFacingError('ABORTED', '附件服务正在关闭。', { key: 'errors.attachments.closing' })
      )
    const completion = Promise.withResolvers<T>()
    this.active.add(completion.promise)
    void Promise.resolve()
      .then(operation)
      .then(completion.resolve, (error: unknown) =>
        completion.reject(describeAttachmentFailure(error))
      )
      .finally(() => this.active.delete(completion.promise))
    return completion.promise
  }

  private async readSnapshot(
    path: string,
    expected: { expectedSize?: number; expectedLastModified?: number }
  ) {
    const before = await stat(path)
    if (!before.isFile())
      throw userFacingError('VALIDATION', '附件路径必须指向普通文件。', {
        key: 'errors.attachments.regularFile',
      })
    assertAttachmentVersion(before, expected)
    const bytes = await textFileIo.readBounded(path, AttachmentMaxBytes)
    if (!bytes)
      throw userFacingError('NOT_FOUND', '找不到附件文件。', { key: 'errors.attachments.notFound' })
    const after = await stat(path)
    if (
      before.dev !== after.dev ||
      before.ino !== after.ino ||
      before.size !== after.size ||
      before.mtimeMs !== after.mtimeMs ||
      before.ctimeMs !== after.ctimeMs ||
      bytes.byteLength !== after.size
    ) {
      throw userFacingError('CONFLICT', '附件读取期间发生变化。', {
        key: 'errors.attachments.changed',
      })
    }
    return { bytes, stats: after }
  }
}
