import { createHash } from 'node:crypto'
import { appendFileSync, closeSync, mkdirSync, openSync, readSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'

import type {
  KernelBackgroundJobOutputStore,
  KernelBackgroundJobStoredOutput,
} from '@velaros-ai/agent'
import { isPresent, Log, optionalWhen, toOptional } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'

import { storagePathService } from '../core/PathService'

/**
 * 后台任务输出在成员 archive 内的私有分区。它不属于模型 workspace；模型只能经
 * `job:read_output` 读取内容，任何返回值都不携带宿主文件路径。
 */
const KernelBackgroundJobOutputDirectoryName = 'background-job-output-v1'
const OutputEncoding = 'utf16le'

interface StoredJobArtifact {
  readonly sessionId: string
  readonly parentSessionId?: string
  readonly directory: string
  readonly path: string
}

type SessionArchivePathResolver = (sessionId: string) => string

/**
 * Desktop 宿主的文件型 {@link KernelBackgroundJobOutputStore}。
 *
 * 文件使用 UTF-16LE：Platform 契约中的 offset/chars 是 JavaScript UTF-16 code unit，
 * 因而一个字符位恒等于两个文件字节，可以按 offset 随机读取而不必每次把整个长输出载入内存。
 * session/job 两级路径只使用完整 SHA-256，不把模型可控 id 直接拼进文件名，也避免清洗碰撞。
 *
 * I/O 错误会记录真实诊断后以不含路径的错误重新抛出。KernelBackgroundJobManager 负责把该
 * job 降级到有界内存缓冲并标记 artifactError；Store 不在宿主边界下方私自吞掉失败。
 */
class DesktopKernelBackgroundJobOutputStore implements KernelBackgroundJobOutputStore {
  private readonly log = Log.tag('DesktopKernelBackgroundJobOutputStore')
  private readonly artifacts = new Map<string, StoredJobArtifact>()

  public constructor(
    private readonly resolveSessionArchivePath: SessionArchivePathResolver = (sessionId) =>
      storagePathService.getSessionArchivePath(sessionId)
  ) {}

  public append(input: {
    jobId: string
    sessionId: string
    parentSessionId?: string
    chunk: string
  }): void {
    assertNonBlank(input.jobId, 'jobId')
    // jobId 是 Manager 的精确 identity（显式 id 不会被 Manager trim），不可在 Store 偷换 key。
    const jobId = input.jobId
    const sessionId = requireNonBlank(input.sessionId, 'sessionId')
    const parentSessionId = optionalTrimmed(input.parentSessionId)
    const artifact = this.resolveArtifact(jobId, sessionId, parentSessionId)

    this.runFileOperation('append', artifact, () => {
      mkdirSync(artifact.directory, { recursive: true, mode: 0o700 })
      appendFileSync(artifact.path, input.chunk, {
        encoding: OutputEncoding,
        mode: 0o600,
      })
    })
  }

  public read(input: { jobId: string; offset: number }): Nullable<KernelBackgroundJobStoredOutput> {
    const artifact = this.artifacts.get(input.jobId)
    if (!artifact) return null

    return this.runFileOperation('read', artifact, () => {
      const byteLength = statSync(artifact.path).size
      if (byteLength % 2 !== 0) {
        throw new AppError('INVARIANT', 'background job output artifact has an invalid byte length')
      }

      const chars = byteLength / 2
      const offset = normalizeReadOffset(input.offset, chars)
      const unreadByteLength = byteLength - offset * 2
      const bytes = Buffer.allocUnsafe(unreadByteLength)
      if (unreadByteLength > 0) this.readBytes(artifact.path, offset * 2, bytes)

      return {
        output: bytes.toString(OutputEncoding),
        chars,
        nextOffset: chars,
      }
    })
  }

  public readAll(input: { jobId: string }): Nullable<KernelBackgroundJobStoredOutput> {
    return this.read({ jobId: input.jobId, offset: 0 })
  }

  public dropJob(jobId: string): void {
    const artifact = this.artifacts.get(jobId)
    if (!artifact) return

    this.runFileOperation('drop-job', artifact, () => {
      rmSync(artifact.path, { force: true })
    })
    this.artifacts.delete(jobId)
  }

  public dropSession(sessionId: string): void {
    const normalizedSessionId = requireNonBlank(sessionId, 'sessionId')

    for (const [jobId, artifact] of this.artifacts) {
      if (
        artifact.sessionId !== normalizedSessionId &&
        artifact.parentSessionId !== normalizedSessionId
      ) {
        continue
      }
      this.dropJob(jobId)
    }

    // 顺带收敛上一次进程遗留、已经不在内存索引里的本会话 artifact。
    const directory = this.resolveOutputDirectory(normalizedSessionId)
    const cleanupArtifact: StoredJobArtifact = {
      sessionId: normalizedSessionId,
      directory,
      path: directory,
    }
    this.runFileOperation('drop-session', cleanupArtifact, () => {
      rmSync(directory, { recursive: true, force: true })
    })
  }

  private resolveArtifact(
    jobId: string,
    sessionId: string,
    parentSessionId?: string
  ): StoredJobArtifact {
    const existing = this.artifacts.get(jobId)
    if (existing) {
      if (existing.sessionId !== sessionId || existing.parentSessionId !== parentSessionId) {
        throw new AppError('INVARIANT', 'background job output artifact owner changed')
      }
      return existing
    }

    const directory = this.resolveOutputDirectory(sessionId)
    const artifact: StoredJobArtifact = {
      sessionId,
      parentSessionId: optionalWhen(isPresent(parentSessionId), parentSessionId),
      directory,
      path: join(directory, `job-${digestId(jobId)}.utf16le`),
    }
    // 先登记再写：即使 append 中途失败，Manager 后续 dropJob 仍能清掉可能留下的半文件。
    this.artifacts.set(jobId, artifact)
    return artifact
  }

  private resolveOutputDirectory(sessionId: string): string {
    return join(
      this.resolveSessionArchivePath(sessionId),
      KernelBackgroundJobOutputDirectoryName,
      `session-${digestId(sessionId)}`
    )
  }

  private readBytes(path: string, position: number, target: Buffer): void {
    const file = openSync(path, 'r')
    try {
      let read = 0
      while (read < target.length) {
        const count = readSync(file, target, read, target.length - read, position + read)
        if (count === 0) {
          throw new AppError('INVARIANT', 'background job output artifact ended unexpectedly')
        }
        read += count
      }
    } finally {
      closeSync(file)
    }
  }

  private runFileOperation<T>(operation: string, artifact: StoredJobArtifact, action: () => T): T {
    try {
      return action()
    } catch (error) {
      this.log.warn('background_job_output_artifact_io_failed', {
        operation,
        sessionKey: digestId(artifact.sessionId),
        artifactKey: digestId(artifact.path),
        error,
      })
      // Manager 会把 message 投影成模型可见 artifactError，故这里不能携带本机绝对路径。
      throw new AppError('STORAGE', `background job output artifact ${operation} failed`)
    }
  }
}

function digestId(value: string): string {
  return createHash('sha256').update(value).digest('hex')
}

function requireNonBlank(value: string, label: string): string {
  const normalized = value.trim()
  if (!normalized) throw new AppError('VALIDATION', `background job output requires ${label}`)
  return normalized
}

function assertNonBlank(value: string, label: string): void {
  requireNonBlank(value, label)
}

function optionalTrimmed(value?: string) {
  const normalized = value?.trim()
  return toOptional(normalized)
}

function normalizeReadOffset(offset: number, chars: number): number {
  if (!Number.isFinite(offset)) return 0
  return Math.max(0, Math.min(Math.floor(offset), chars))
}

export {
  DesktopKernelBackgroundJobOutputStore,
  KernelBackgroundJobOutputDirectoryName,
  type SessionArchivePathResolver,
}
