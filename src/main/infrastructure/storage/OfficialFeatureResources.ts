import { constants } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { join } from 'node:path'

import { createMarkItDownLocator } from '@velaros-ai/capabilities/office/locator'
import { AppError } from '@velaros-ai/velaros/core/error'

/** 安装校验和会话启动使用同一个原生入口。root 为该安装代次的 resources 目录。 */
export function officialFeatureExecutable(root: string, id: 'computeruse' | 'python'): string {
  const target = join(root, id, `${id}-${process.platform}-${process.arch}`)
  if (id === 'computeruse')
    return join(target, process.platform === 'win32' ? 'cua-driver.exe' : 'cua-driver')
  return join(target, 'python', process.platform === 'win32' ? 'python.exe' : 'bin/python3')
}

export async function verifyOfficialResources(root: string, id: string): Promise<void> {
  if (id === 'markitdown' && !createMarkItDownLocator({ resourceRoots: [root] }).resolve())
    throw new AppError('UNAVAILABLE', 'Feature archive is missing its MarkItDown runtime')
  if (id === 'computeruse' || id === 'python') {
    const file = officialFeatureExecutable(root, id)
    if (!(await stat(file)).isFile())
      throw new AppError('VALIDATION', 'Missing native Feature program')
    await access(file, process.platform === 'win32' ? constants.R_OK : constants.X_OK)
  }
  if (id === 'office') {
    for (const entry of [
      'preview/index.html',
      'preview/preview.js',
      'runtime/launch.mjs',
      'runtime/execute.mjs',
    ]) {
      const info = await stat(join(root, 'office', entry))
      if (!info.isFile() || !info.size || info.size > 16 * 1024 * 1024)
        throw new AppError('VALIDATION', 'Missing or oversized Office runtime asset')
    }
  }
}
