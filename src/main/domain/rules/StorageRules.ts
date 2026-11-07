import { dirname, resolve } from 'node:path'

import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import { z } from 'zod'

import { isPlainObject, isString } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { userFacingError } from '@shared/UserFacingError'

import { single } from '../../adapters/ipc/schemaPrimitives'
import type { IpcRequestArgsSchema } from '../../adapters/ipc/types'
import type {
  DataRootLockRecord,
  DataRootResolverInput,
  SchemaGenerationAssessment,
  SchemaGenerationReadResult,
} from '../types/StorageTypes'

const DATA_ROOT_FLAG = '--data-root'
const DATA_ROOT_ENV_KEY = 'VELAROS_DATA_ROOT'

/** 按固定次序解析数据根目录：flag > env > 宿主默认。 */
export function resolveDataRoot(input: DataRootResolverInput): string {
  const flagValue = readDataRootFlag(input.argv)
  if (flagValue) return resolve(input.cwd, flagValue)

  const envValue = trimToNull(input.env[DATA_ROOT_ENV_KEY])
  if (envValue) return resolve(input.cwd, envValue)

  return resolve(input.cwd, input.platformDefault)
}

/** 从 argv 提取 `--data-root` 的取值；缺省或空白返回 null。 */
function readDataRootFlag(argv: readonly string[]): Nullable<string> {
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]
    if (!arg) continue

    if (arg.startsWith(`${DATA_ROOT_FLAG}=`))
      return trimToNull(arg.slice(DATA_ROOT_FLAG.length + 1))

    if (arg === DATA_ROOT_FLAG) {
      // 取下一个参数作为值；下一个是另一个 flag 或缺失则视为未提供。
      const next = argv[index + 1]
      if (next && !next.startsWith('-')) return trimToNull(next)
      return null
    }
  }
  return null
}

/** 外部 API 交界的缺省归一：undefined / 空白 → null，否则去空白。 */
function trimToNull(value: LooseOptional<string>): Nullable<string> {
  if (!isString(value)) return null
  const trimmed = value.trim()
  return trimmed ? trimmed : null
}

/** 解析诊断记录；不完整记录不能用于展示确定的持锁身份。 */
export function parseLockRecord(value: unknown): Nullable<DataRootLockRecord> {
  if (
    !isPlainObject(value) ||
    !Number.isSafeInteger(value.pid) ||
    Number(value.pid) <= 0 ||
    !isString(value.ownerId) ||
    !value.ownerId.trim()
  )
    return null
  return {
    pid: Number(value.pid),
    ownerId: value.ownerId,
    version: isString(value.version) ? value.version : 'unknown',
    startedAt: isString(value.startedAt) ? value.startedAt : 'unknown',
  }
}

/** 标记必须携带正整数代际，其他内容保守判为损坏。 */
export function parseSchemaGeneration(value: unknown): SchemaGenerationReadResult {
  if (
    !isPlainObject(value) ||
    !Number.isSafeInteger(value.generation) ||
    Number(value.generation) < 1
  )
    return { kind: 'corrupt' }
  return {
    kind: 'record',
    record: {
      generation: Number(value.generation),
      writerVersion: isString(value.writerVersion) ? value.writerVersion : 'unknown',
    },
  }
}

/** 按宿主支持的格式代际评估写入准入。 */
export function assessSchemaGeneration(
  read: SchemaGenerationReadResult,
  supportedGeneration: number
): SchemaGenerationAssessment {
  if (read.kind === 'corrupt')
    return {
      blocked: true,
      reason: 'corrupt',
      rootGeneration: null,
      writerVersion: 'unknown',
      supportedGeneration,
    }
  if (read.kind === 'record' && read.record.generation !== supportedGeneration)
    return {
      blocked: true,
      reason: 'mismatch',
      rootGeneration: read.record.generation,
      writerVersion: read.record.writerVersion,
      supportedGeneration,
    }
  return { blocked: false }
}

/** 将共享加密错误映射到 Desktop 的用户提示键。 */
export function credentialStorageError(error: unknown): unknown {
  if (error instanceof AppError && error.context.reason === 'key-format')
    return userFacingError('SECURITY', '本地凭据主密钥格式无效。', {
      key: 'errors.storage.credentialKeyInvalid',
    })
  if (error instanceof AppError && error.context.reason === 'payload-format')
    return userFacingError('SECURITY', '本地凭据密文格式无效。', {
      key: 'errors.storage.credentialPayloadInvalid',
    })
  return error
}

/** 已删除资源拒绝迟到写入时，附带 Desktop 的提示键。 */
export function closedStorageResourceError(key: string): AppError {
  return userFacingError(
    'STORAGE_RESOURCE_CLOSED',
    '会话已删除，拒绝迟到的存储写入。',
    { key: 'errors.storage.sessionClosed' },
    { context: { key } }
  )
}

/** 规范化单个项目名称，结果必须是项目容器的直接子目录。 */
export function resolveProjectDirectory(root: string, name: string): string {
  const normalized = name.trim().normalize('NFC')
  if (
    !normalized ||
    normalized === '.' ||
    normalized === '..' ||
    // eslint-disable-next-line no-control-regex -- 名字里不许有控制字符，正则就是要匹配它们
    /[<>:"/\\|?*\x00-\x1f]/u.test(normalized)
  ) {
    throw new AppError('VALIDATION', '项目名称无效。')
  }
  const directory = resolve(root, normalized)
  if (dirname(directory) !== root) throw new AppError('SECURITY', '项目目录超出默认项目空间。')
  return directory
}

export const StorageIpcRequestArgSchemas = {
  [IpcChannel.Project_CreateDirectory]: single(z.object({ name: z.string() })),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
