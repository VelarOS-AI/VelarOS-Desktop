import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

interface StoredFile {
  name: string
  type: string
  lastModified: number
  bytes: number[]
}
const files = new WeakMap<File, StoredFile>()
const pending = new Map<File, Promise<void>>()
export function hasPendingComposerFiles(): boolean {
  return pending.size > 0
}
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

/** 选择附件时立即读取内容；后续同步退出快照复用已读取的字节。 */
export function prepareComposerFiles(scopeId: string, attachments: readonly File[]): void {
  for (const file of attachments) {
    if (files.has(file) || pending.has(file)) continue
    const task = file
      .arrayBuffer()
      .then((buffer) => {
        files.set(file, {
          name: file.name,
          type: file.type,
          lastModified: file.lastModified,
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

export async function waitForComposerFiles(): Promise<void> {
  await Promise.all(pending.values())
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
    files.set(file, stored)
    return file
  })
}
