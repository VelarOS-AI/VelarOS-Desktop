import { randomUUID } from 'node:crypto'
import { rm } from 'node:fs/promises'
import { join } from 'node:path'

import { writeFileAtomically } from '@velaros-ai/velaros/core/utils/FilePersistence'

import type { HookCaptureInput } from '../../domain/types/HooksTypes'

/** 截图产物持久化；默认目录由宿主注入，每次写入拥有独立文件。 */
export interface HookCaptureStoreApi {
  write(input: HookCaptureInput): Promise<string>
  remove(filePath: string): Promise<void>
}

export class HookCaptureStore implements HookCaptureStoreApi {
  constructor(private readonly defaultOutputDir: string) {}

  public async write(input: HookCaptureInput): Promise<string> {
    const safeSessionId =
      input.sessionId
        .trim()
        .replace(/[^\w.-]/g, '_')
        .slice(0, 100) || 'window'
    const filePath = join(
      input.outputDir ?? this.defaultOutputDir,
      `velaros-window-${safeSessionId}-${randomUUID()}.png`
    )
    // 在首个 await 前固定输入，调用者复用原生图像缓冲区不会改变写入内容。
    const png = new Uint8Array(input.png)
    await writeFileAtomically(filePath, png, { mode: 0o600 })
    return filePath
  }

  public remove(filePath: string): Promise<void> {
    return rm(filePath, { force: true })
  }
}
