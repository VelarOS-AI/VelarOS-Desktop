import { constants } from 'node:fs'
import { open } from 'node:fs/promises'

import { Log } from '@velaros-ai/core'
import { resolveDatedLogFilePath } from '@velaros-ai/core/logger/node'

import type { FeedbackEvidenceTextEntry } from '../../domain/types/FeedbackTypes'

const MaximumLogTailBytes = 1_024 * 1_024

/** 反馈只读取宿主指定的主日志尾部，拒绝符号链接，不接受模型提供的路径。 */
export class FeedbackLogReader {
  public constructor(private readonly path: string) {}

  public async read(): Promise<FeedbackEvidenceTextEntry[]> {
    try {
      const handle = await open(
        resolveDatedLogFilePath(this.path),
        constants.O_RDONLY | constants.O_NOFOLLOW
      )
      try {
        const metadata = await handle.stat()
        if (!metadata.isFile()) return []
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
