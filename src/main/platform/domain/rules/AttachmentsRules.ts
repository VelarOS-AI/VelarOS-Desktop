import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import type { IpcRequestArgsSchema } from '../../adapters/ipc/types'
import { z } from 'zod'
import {
  OptionalNumberSchema,
  OptionalStringSchema,
  RequiredStringSchema,
  single,
  withSession,
} from '../../adapters/ipc/schemaPrimitives'

import { TextFileErrorCodes } from '@velaros-ai/core/text-files/contracts'
import { AppError } from '@velaros-ai/core/error'
import { userFacingError } from '@shared/errors/UserFacingError'

/** 附件预览、恢复与保存使用同一字节预算。 */
export const AttachmentMaxBytes = 100 * 1024 * 1024
/** 容忍来源文件记录按秒截断的修改时间。 */
const ModificationTimeToleranceMs = 1000

/** 核对调用方保存的附件元数据。 */
export function assertAttachmentVersion(
  actual: { size: number; mtimeMs: number },
  expected: { expectedSize?: number; expectedLastModified?: number }
): void {
  if (
    (Number.isFinite(expected.expectedSize) && expected.expectedSize !== actual.size) ||
    (Number.isFinite(expected.expectedLastModified) &&
      Math.abs(expected.expectedLastModified! - actual.mtimeMs) > ModificationTimeToleranceMs)
  ) {
    throw userFacingError('CONFLICT', '附件文件已被修改，请重新读取后再操作。', {
      key: 'errors.attachments.changed',
    })
  }
}

/** 附件路径保留宿主路径形式，先拒绝空输入。 */
export function normalizeAttachmentPath(path: string): string {
  const normalized = path.trim()
  if (!normalized)
    throw userFacingError('VALIDATION', '附件文件路径不能为空。', {
      key: 'errors.attachments.pathRequired',
    })
  return normalized
}

/** 将当前 Platform 文件错误映射到产品文案；其他 I/O 错误保留原始原因。 */
export function describeAttachmentFailure(error: unknown): unknown {
  const code =
    error instanceof AppError ? error.code : (error as NodeJS.ErrnoException | null)?.code
  if (code === 'ENOENT')
    return userFacingError(
      'NOT_FOUND',
      '找不到附件文件。',
      { key: 'errors.attachments.notFound' },
      { cause: error }
    )
  if (code === TextFileErrorCodes.tooLarge)
    return userFacingError(
      'VALIDATION',
      '附件文件超过自动处理上限。',
      { key: 'errors.attachments.tooLarge' },
      { cause: error }
    )
  if (code === TextFileErrorCodes.notRegular)
    return userFacingError(
      'VALIDATION',
      '附件路径必须指向可原子保存的普通文件。',
      { key: 'errors.attachments.regularFile' },
      { cause: error }
    )
  if (code === TextFileErrorCodes.externalEdit)
    return userFacingError(
      'CONFLICT',
      '附件文件已被修改。',
      { key: 'errors.attachments.changed' },
      { cause: error }
    )
  return error
}

export const SystemLocalAttachmentFileRequestSchema = withSession({
  path: RequiredStringSchema,
  name: OptionalStringSchema,
  mediaType: OptionalStringSchema,
  expectedSize: OptionalNumberSchema,
  expectedLastModified: OptionalNumberSchema,
})

export const SystemLocalAttachmentFileWriteRequestSchema = withSession({
  path: RequiredStringSchema,
  content: z.string(),
  expectedSize: OptionalNumberSchema,
  expectedLastModified: OptionalNumberSchema,
})

export const AttachmentsIpcRequestArgSchemas = {
  [IpcChannel.System_ReadLocalAttachmentFile]: single(SystemLocalAttachmentFileRequestSchema),
  [IpcChannel.System_WriteLocalAttachmentFile]: single(SystemLocalAttachmentFileWriteRequestSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
