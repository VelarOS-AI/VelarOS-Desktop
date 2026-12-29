import type { ScriptExecutionBlock } from '@velaros/ipc/protocol'

import { readScriptHeading } from '@velaros-ai/ui/conversation'
import type { ScriptExecutionBlock as ConversationScriptExecutionBlock } from '@velaros-ai/ui/conversation/contracts'
import { toOptional } from '@velaros-ai/velaros/core'

/** 主会话、子 Agent 和任务记录共用标题规则，进程结果仍与 Kernel 调用分开存档。 */
export function projectScriptExecutionBlockForUi(
  block: ScriptExecutionBlock
): ConversationScriptExecutionBlock {
  return {
    type: 'script-execution',
    id: block.id,
    kind: block.kind,
    language: block.language,
    title:
      block.kind === 'blobs'
        ? (block.blobName ?? '')
        : [readScriptHeading(block.source), block.repairNote].filter(Boolean).join(' · '),
    status: block.status,
    startedAt: block.startedAt,
    source: block.source,
    sourceTruncated: block.sourceTruncated,
    // 进程回执仅适配到通用结果视图，持久层仍分别保留进程结果与 Kernel 调用。
    calls: block.processOutput
      ? [
          {
            module: block.language ?? 'node',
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
    durationMs: block.durationMs,
  }
}
