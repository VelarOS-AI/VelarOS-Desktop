import { readdirSync, statSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'

import {
  type ContextAttentionReplayRecorderFactory,
  JsonlContextAttentionReplayRecorder,
} from '@velaros-ai/agent-runtime'
import { logRuntime } from '@velaros-ai/core/logger'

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
 * 构建注意力路由的回放记录器工厂，接到应用存储：每个会话一个 JSONL，
 * `bun run context:replay` / `context:benchmark` 直接以这些文件为输入。
 * 返回值交给 {@link ContextAttentionSessionRegistry} 构造参数持有。
 *
 * 落盘目录不可用时返回 null（无持久化降级），不影响模型请求编译。
 */
export function createContextAttentionReplayRecorderFactory(): Nullable<ContextAttentionReplayRecorderFactory> {
  try {
    const dir = storagePathService.getContextReplaysDir()
    pruneOldReplayFiles(dir)
    log.info('context attention replay persistence installed', { dir })
    return (sessionId) => {
      const filePath = join(dir, `${sanitizeSessionFileName(sessionId)}.jsonl`)
      return new JsonlContextAttentionReplayRecorder(filePath, { maxBytes: MaxReplayFileBytes })
    }
  } catch (error) {
    log.warn('context attention replay persistence unavailable; routing continues without it', {
      error: String(error),
    })
    return null
  }
}
