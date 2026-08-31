import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { AppError } from '@velaros-ai/core/error'

const SafeMarketModIdPattern = /^[a-zA-Z0-9][a-zA-Z0-9._-]*$/u

function assertSafeMarketModId(id: string): void {
  if (!SafeMarketModIdPattern.test(id) || id.includes('..')) {
    throw new AppError('VALIDATION', `Mod 市场产物 id「${id}」不是合法路径段。`)
  }
}

export async function saveOfficialModMarketArchive(
  cacheRoot: string,
  id: string,
  bytes: Uint8Array
): Promise<string> {
  if (!isAbsolute(cacheRoot)) throw new AppError('VALIDATION', 'Mod 市场缓存根必须是绝对路径。')
  assertSafeMarketModId(id)
  await mkdir(cacheRoot, { recursive: true })
  const archivePath = join(cacheRoot, `${id}.velarmod`)
  await writeFile(archivePath, bytes)
  return archivePath
}

export function readOfficialModMarketLocalBytes(url: URL): Promise<Buffer> {
  return readFile(fileURLToPath(url))
}
