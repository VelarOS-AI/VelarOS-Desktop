/**
 * 域：方言注册表——按 descriptor 声明的 `dialect` 造适配器实例。
 *
 * 一个方言一个文件、一条会话一个实例（适配器持有进程与审批等待表，跨会话共享会串台）。
 * 未实装的方言在这里显式炸掉而不是回落到某个「差不多」的实现：方言选错的症状是
 * 事件全乱、审批接不上，回落只会把「没接」伪装成「接了但不对」。
 */
import { AppError } from '@velaros-ai/core/error'

import type { EngineDescriptor, EngineDialectAdapter } from '../types'

import { ClaudeAgentSdkDialect } from './claudeAgentSdk'
import { CodexAppServerDialect } from './codexAppServer'

export { ClaudeAgentSdkDialect } from './claudeAgentSdk'
export { CodexAppServerDialect } from './codexAppServer'

export function createEngineDialectAdapter(descriptor: EngineDescriptor): EngineDialectAdapter {
  switch (descriptor.dialect) {
    case 'claude-agent-sdk':
      return new ClaudeAgentSdkDialect(descriptor)
    case 'codex-app-server':
      return new CodexAppServerDialect(descriptor)
    case 'jsonl-exec':
      // 朴素档（一次性 `exec --json` 行流）是 pi 的预留位，没有引擎声明它。
      throw new AppError('NOT_FOUND', '朴素 jsonl-exec 方言尚未实装。', undefined, {
        engineId: descriptor.id,
        dialect: descriptor.dialect,
      })
  }
}
