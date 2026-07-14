import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

interface WriteWindowCaptureArtifactOptions {
  outputDir: string
  sessionId: string
  png: Uint8Array
}

/** 将 Hook 窗口截图集中落盘，避免启动装配层直接持有文件系统写入职责。 */
export async function writeWindowCaptureArtifact({
  outputDir,
  sessionId,
  png,
}: WriteWindowCaptureArtifactOptions): Promise<string> {
  await mkdir(outputDir, { recursive: true })
  const safeSessionId = sessionId.trim().replace(/[^\w.-]/g, '_')
  const filePath = join(outputDir, `velaros-window-${safeSessionId}-${Date.now()}.png`)
  await writeFile(filePath, png)
  return filePath
}
