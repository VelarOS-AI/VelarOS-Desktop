import { readdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

import {
  JsonlContextAttentionReplayRecorder,
  setContextAttentionReplayRecorderFactory,
} from '@velaros/agent-runtime'
import { logRuntime } from '@velaros/core/logger'

import { storagePathService } from '../../storage/core/PathService'

const log = logRuntime.tag('ContextAttentionReplayWiring')

/** 每个会话回放文件的滚动上限；超过后 recorder 自行清空重写。 */
const MaxReplayFileBytes = 2_000_000
/** 目录内最多保留多少个会话回放文件，超出按 mtime 淘汰最旧。 */
const MaxReplayFiles = 24

function sanitizeSessionFileName(sessionId: string): string {
  return sessionId.replaceAll(/[^\w.-]+/gu, '_').slice(0, 120) || 'unknown-session'
}

function pruneOldReplayFiles(dir: string): void {
  const files = readdirSync(dir)
    .filter((name) => name.endsWith('.jsonl'))
    .map((name) => {
      const filePath = join(dir, name)
      return { filePath, mtimeMs: statSync(filePath).mtimeMs }
    })
    .sort((left, right) => right.mtimeMs - left.mtimeMs)

  for (const { filePath } of files.slice(MaxReplayFiles)) {
    unlinkSync(filePath)
  }
}

/**
 * 把注意力路由的回放记录接到应用存储：每个会话一个 JSONL，
 * `bun run context:replay` / `context:benchmark` 直接以这些文件为输入。
 *
 * 落盘失败只降级为无持久化，不影响模型请求编译。
 */
export function installContextAttentionReplayPersistence(): void {
  try {
    const dir = storagePathService.getContextReplaysDir()
    pruneOldReplayFiles(dir)
    setContextAttentionReplayRecorderFactory((sessionId) => {
      const filePath = join(dir, `${sanitizeSessionFileName(sessionId)}.jsonl`)
      return new JsonlContextAttentionReplayRecorder(filePath, { maxBytes: MaxReplayFileBytes })
    })
    log.info('context attention replay persistence installed', { dir })
  } catch (error) {
    log.warn('context attention replay persistence unavailable; routing continues without it', {
      error: String(error),
    })
  }
}
