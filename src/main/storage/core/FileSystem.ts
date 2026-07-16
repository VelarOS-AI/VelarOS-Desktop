import { existsSync, realpathSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'

export function storagePathExistsSync(path: string): boolean {
  return existsSync(path)
}

export function storageRealpathSync(path: string): string {
  return realpathSync(path)
}

export async function ensureStorageDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true })
}

export async function createStorageDirectory(path: string): Promise<void> {
  await mkdir(path)
}

export async function writeStorageTextFile(path: string, content: string): Promise<void> {
  await writeFile(path, content)
}
