import { randomUUID } from 'node:crypto'
import { mkdir, open, rename, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { safeFetch } from '@velaros-ai/agent'
import { AppError } from '@velaros-ai/core/error'

import { storagePathService } from '../../../../main/platform/bootstrap/assembly/SharedResources'
import type { GeneratedMediaKind, ProviderBinaryResult } from '../contracts'

const MaximumBytes = Object.freeze({
  image: 32 * 1024 * 1024,
  video: 512 * 1024 * 1024,
} satisfies Record<GeneratedMediaKind, number>)

async function removePartial(path: string): Promise<void> {
  try {
    await unlink(path)
  } catch {
    // arch-guard:silent-catch-ok 临时文件可能尚未创建或已被清理。
  }
}

async function downloadBounded(
  url: string,
  headers: Readonly<Record<string, string>> | undefined,
  targetPath: string,
  maximumBytes: number,
  signal: AbortSignal
): Promise<number> {
  const response = await safeFetch(url, { headers, signal })
  if (!response.ok || !response.body)
    throw new AppError('UNAVAILABLE', `生成服务返回的媒体文件无法下载（HTTP ${response.status}）。`)

  const announcedSize = Number(response.headers.get('content-length') ?? 0)
  if (announcedSize > maximumBytes)
    throw new AppError('VALIDATION', `生成文件超过大小上限（${maximumBytes} bytes）。`)

  const handle = await open(targetPath, 'wx')
  let total = 0
  try {
    const reader = response.body.getReader()
    while (true) {
      signal.throwIfAborted()
      const part = await reader.read()
      if (part.done) break
      total += part.value.byteLength
      if (total > maximumBytes)
        throw new AppError('VALIDATION', `生成文件超过大小上限（${maximumBytes} bytes）。`)
      await handle.write(part.value)
    }
  } finally {
    await handle.close()
  }
  return total
}

export async function persistGeneratedMedia(
  modId: string,
  kind: GeneratedMediaKind,
  generated: ProviderBinaryResult,
  signal: AbortSignal
): Promise<{ readonly path: string; readonly name: string; readonly size: number }> {
  if (!!generated.bytes === !!generated.url)
    throw new AppError('VALIDATION', '生成服务必须且只能返回一种媒体载荷。')

  const directory = join(storagePathService.getModDataDir(modId), 'generated')
  await mkdir(directory, { recursive: true })
  const name = `${kind}-${Date.now()}-${randomUUID()}.${generated.extension}`
  const finalPath = join(directory, name)
  const partialPath = `${finalPath}.partial`
  const maximumBytes = MaximumBytes[kind]

  try {
    let size = 0
    if (generated.bytes) {
      size = generated.bytes.byteLength
      if (size > maximumBytes)
        throw new AppError('VALIDATION', `生成文件超过大小上限（${maximumBytes} bytes）。`)
      await writeFile(partialPath, generated.bytes, { flag: 'wx' })
    } else {
      size = await downloadBounded(
        generated.url!,
        generated.downloadHeaders,
        partialPath,
        maximumBytes,
        signal
      )
    }
    signal.throwIfAborted()
    await rename(partialPath, finalPath)
    return { path: finalPath, name, size }
  } catch (error) {
    await removePartial(partialPath)
    throw error
  }
}
