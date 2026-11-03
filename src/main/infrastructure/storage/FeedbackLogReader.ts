import { constants } from 'node:fs'
import { lstat, open } from 'node:fs/promises'

import { Log } from '@velaros-ai/velaros/core'
import { resolveDatedLogFilePath } from '@velaros-ai/velaros/core/logger/node'

import type { FeedbackEvidenceTextEntry } from '../../domain/types/FeedbackTypes'

const MaximumLogTailBytes = 1_024 * 1_024

/** 反馈只读取宿主指定的主日志尾部，拒绝符号链接，不接受模型提供的路径。 */
export class FeedbackLogReader {
  public constructor(private readonly path: string) {}

  public async read(): Promise<FeedbackEvidenceTextEntry[]> {
    try {
      const path = resolveDatedLogFilePath(this.path)
      const before = await lstat(path)
      if (!before.isFile()) return []
      const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW)
      try {
        const metadata = await handle.stat()
        // Windows 没有 O_NOFOLLOW；打开前后都检查路径，并把句柄绑定到同一个普通文件。
        const after = await lstat(path)
        if (
          !metadata.isFile() ||
          !after.isFile() ||
          before.dev !== metadata.dev ||
          before.ino !== metadata.ino ||
          after.dev !== metadata.dev ||
          after.ino !== metadata.ino
        )
          return []
        const length = Math.min(metadata.size, MaximumLogTailBytes)
        const buffer = Buffer.alloc(length)
        const { bytesRead } = await handle.read(
          buffer,
          0,
          length,
          Math.max(0, metadata.size - length)
        )
        return [{ path: 'logs/main.log', content: buffer.subarray(0, bytesRead).toString('utf8') }]
      } finally {
        await handle.close()
      }
    } catch (error) {
      Log.tag('FeedbackLogReader').caught(
        'Feedback log unavailable; environment diagnostics remain available',
        error
      )
      return []
    }
  }
}
