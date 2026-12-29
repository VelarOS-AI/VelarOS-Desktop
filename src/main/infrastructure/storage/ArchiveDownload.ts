/** 将发行响应写入调用方独占的暂存路径，按实际落盘字节报告进度并核对发行摘要。 */
import { createHash } from 'node:crypto'
import { open } from 'node:fs/promises'

import { AppError } from '@velaros-ai/velaros/core/error'

export interface ArchiveIntegrity {
  readonly size: number
  readonly sha256: string
}

export interface ArchiveDownloadProgress {
  waitForResume?(): Promise<void>
  received(bytes: number): void
  verifying(): void
  installing(): void
}

export async function writeVerifiedArchive(
  path: string,
  response: Response,
  { size, sha256 }: ArchiveIntegrity,
  options: {
    maxBytes: number
    signal: AbortSignal
    progress?: LooseOptional<ArchiveDownloadProgress>
  }
): Promise<void> {
  const { maxBytes, signal, progress } = options
  const { body } = response
  const hash = createHash('sha256')
  let written = 0
  try {
    signal.throwIfAborted()
    if (!response.ok || !body)
      throw new AppError('NETWORK', `Archive download failed: ${response.status}`)
    if (!Number.isSafeInteger(size) || size < 1)
      throw new AppError('VALIDATION', 'Invalid release archive size')
    if (size > maxBytes) throw new AppError('LIMIT', 'Archive exceeds the download limit')

    await using file = await open(path, 'wx', 0o600)
    // pipeTo 将取消传给尚在等下一块的响应，并等待正在进行的写入结束再关闭文件。
    await body.pipeTo(
      new WritableStream<Uint8Array>({
        async write(chunk) {
          const next = written + chunk.byteLength
          if (next > size) throw new AppError('LIMIT', 'Archive exceeds its declared size')
          // 写入端等待时 pipeTo 对响应施加背压，取消会唤醒等待并清理暂存。
          await progress?.waitForResume?.()
          await file.writeFile(chunk)
          await progress?.waitForResume?.()
          hash.update(chunk)
          written = next
          progress?.received(written)
        },
      }),
      { signal }
    )
  } catch (error) {
    // 开始传输之前失败时，响应仍由本层负责释放。
    if (body && !body.locked && !response.bodyUsed) {
      try {
        await body.cancel(error)
      } catch (cleanupError) {
        throw new AggregateError(
          [error, cleanupError],
          'Archive download and response cleanup failed'
        )
      }
    }
    throw error
  }
  signal.throwIfAborted()
  await progress?.waitForResume?.()
  progress?.verifying()
  if (written !== size || hash.digest('hex') !== sha256)
    throw new AppError('VALIDATION', 'Archive checksum or size mismatch')
}
