import type { ScriptExecutionBlock } from '@velaros/ipc/protocol'

import type { ScriptExecutionBlock as ConversationScriptExecutionBlock } from '@velaros-ai/ui/conversation/contracts'
import { isBlank, isNonBlankString, toNullable, toOptional } from '@velaros-ai/velaros/core'

/**
 * 脚本卡给界面的样子。卡片的描述只取脚本第一行的注释（模型在每段脚本开头写的那句「// 查系统版本」），
 * 执行卡与观察卡同一个来源；没写注释就留空，由界面按第一次调用的「模块 · 操作」兜底。回合里的旁白
 * 照常作为正文显示，不挪进卡片。
 */
export function projectScriptExecutionBlockForUi(
  block: ScriptExecutionBlock
): ConversationScriptExecutionBlock {
  return {
    type: 'script-execution',
    id: block.id,
    kind: block.kind ?? 'execute',
    title:
      block.kind === 'blobs' ? (block.blobName ?? '') : (readLeadingComment(block.source) ?? ''),
    status: block.status,
    startedAt: block.startedAt,
    source: block.source,
    sourceTruncated: block.sourceTruncated,
    // 进程回执仅适配到通用结果视图，持久层仍分别保留进程结果与 Kernel 调用。
    calls: block.processOutput
      ? [
          {
            module: block.language === 'shell' ? 'shell' : 'node',
            operation: 'execute',
            status:
              block.status === 'writing' || block.status === 'queued' || block.status === 'running'
                ? 'pending'
                : block.status,
            effect: 'unknown',
            input: '',
            inputTruncated: false,
            output: block.processOutput,
            outputTruncated: !!block.processOutputTruncated,
          },
          ...block.calls,
        ]
      : block.calls,
    error: toOptional(block.error),
    durationMs: toNullable(block.durationMs),
  }
}

function readLeadingComment(source: string): Nullable<string> {
  const first = source.split('\n').find((line) => !isBlank(line))
  const comment = first ? /^\s*(?:\/\/|#)\s*(.+)$/u.exec(first)?.[1]?.trim() : undefined
  return isNonBlankString(comment) ? comment : null
}
