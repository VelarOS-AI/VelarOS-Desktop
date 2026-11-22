import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { rendererIpcAvailable, resolveDroppedFilePath } from '@/ipc'
import { ChatComposerInlineFileMaxBytes } from '@/utils/chat/chatComposerLimits'

interface StoredFile {
  name: string
  type: string
  lastModified: number
  bytes: number[]
  size?: number
  path?: string
}
const files = new WeakMap<File, StoredFile>()
const pending = new Map<File, Promise<void>>()
const listeners = new Set<(scopeId: string) => void>()

export function subscribeComposerPersistence(listener: (scopeId: string) => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function notifyComposerPersistence(scopeId: string): void {
  for (const listener of listeners) listener(scopeId)
}

export function resolveComposerFilePath(file: File): string {
  return files.get(file)?.path ?? (rendererIpcAvailable ? resolveDroppedFilePath(file) : '')
}

/** 有路径的普通附件只保存文件信息；内嵌内容采用与图片发送相同的单文件上限。 */
export function prepareComposerFiles(scopeId: string, attachments: readonly File[]): void {
  for (const file of attachments) {
    if (files.has(file) || pending.has(file)) continue
    const metadata = {
      name: file.name,
      type: file.type,
      lastModified: file.lastModified,
      size: file.size,
      path: resolveComposerFilePath(file),
    }
    if (
      (!file.type.startsWith('image/') && metadata.path) ||
      file.size > ChatComposerInlineFileMaxBytes
    ) {
      files.set(file, { ...metadata, bytes: [] })
      continue
    }
    const task = file
      .arrayBuffer()
      .then((buffer) => {
        files.set(file, {
          ...metadata,
          bytes: Array.from(new Uint8Array(buffer)),
        })
      })
      .catch((error) => {
        Log.tag('composer-persistence').error('草稿附件读取失败', { error, name: file.name })
        throw error
      })
      .finally(() => {
        pending.delete(file)
      })
    pending.set(file, task)
    void task.then(
      () => notifyComposerPersistence(scopeId),
      () => undefined
    )
  }
}

export async function waitForComposerFiles(attachments: readonly File[]): Promise<void> {
  await Promise.all(attachments.map((file) => pending.get(file)))
}

export function serializeComposerFiles(attachments: readonly File[]): StoredFile[] {
  return attachments.map((file) => {
    const stored = files.get(file)
    if (!stored) throw new AppError('VALIDATION', '草稿附件尚未完成读取')
    return stored
  })
}

export function restoreComposerFiles(attachments: readonly StoredFile[]): File[] {
  return attachments.map((stored) => {
    const file = new File([new Uint8Array(stored.bytes)], stored.name, {
      type: stored.type,
      lastModified: stored.lastModified,
    })
    // 普通附件恢复后仍按原有大小做展示和去重，无需物化文件内容。
    if (stored.size !== undefined && stored.size !== file.size)
      Object.defineProperty(file, 'size', { value: stored.size })
    files.set(file, stored)
    return file
  })
}
