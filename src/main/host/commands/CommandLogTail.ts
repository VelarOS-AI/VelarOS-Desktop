import { open } from 'node:fs/promises'
import { StringDecoder } from 'node:string_decoder'

import { Log } from '@velaros-ai/core'

/** 按字节上限读取命令日志尾部，保留完整的 UTF-8 字符并支持日志继续写入。 */
export async function readCommandLogTail(
  logPath: string,
  maxBytes: number
): Promise<Nullable<string>> {
  const handle = await open(logPath, 'r').catch((error) => {
    Log.tag('CommandLogTail').debug('打开命令日志失败，使用持久预览', { logPath, error })
    return null
  })
  if (!handle) return null

  try {
    const stats = await handle.stat()
    const bytesToRead = Math.min(stats.size, maxBytes)
    if (bytesToRead <= 0) return null

    const position = Math.max(stats.size - bytesToRead, 0)
    const buffer = Buffer.alloc(bytesToRead)
    const { bytesRead } = await handle.read(buffer, 0, bytesToRead, position)
    let start = 0
    if (position > 0) {
      // 字节上限可能使读取起点落在 UTF-8 字符内部。
      while (start < bytesRead && (buffer[start]! & 0xc0) === 0x80) start += 1
    }

    // 末尾字符未写完整时留待下一次读取，避免提前生成替换字符。
    return new StringDecoder('utf8').write(buffer.subarray(start, bytesRead)).trim() || null
  } catch (error) {
    // 日志可能在读取中被轮转或设备暂时不可用；调用方仍可使用持久预览。
    Log.tag('CommandLogTail').debug('读取命令日志失败，使用持久预览', { logPath, error })
    return null
  } finally {
    await handle.close().catch((error) => {
      Log.tag('CommandLogTail').debug('关闭命令日志失败', { logPath, error })
    })
  }
}
