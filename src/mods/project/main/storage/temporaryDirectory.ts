import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Log } from '@velaros-ai/core'

/** 项目 Git 操作独占临时 index 或补丁目录；工作结束后回收，清理失败保留诊断。 */
export async function withProjectTemporaryDirectory<T>(
  prefix: string,
  work: (directory: string) => Promise<T>
): Promise<T> {
  const directory = await mkdtemp(join(tmpdir(), prefix))
  try {
    return await work(directory)
  } finally {
    await rm(directory, { recursive: true, force: true }).catch((error) => {
      Log.tag('ProjectTemporaryDirectory').warn('项目临时目录清理失败', { directory, error })
    })
  }
}
