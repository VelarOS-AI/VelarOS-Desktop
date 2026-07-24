import { isObject, toNullable } from '@velaros/core'
import type { ChatMessage } from '@velaros/core/types'

import {
  isSiteBoundSpace,
  resolveWorkspaceSpaceKind,
} from '@components/business/workspace/workspaceSpaceDescriptors'

function isBrowserWorkspaceActivationBlock(
  block: ChatMessage['blocks'][number]
): block is Extract<ChatMessage['blocks'][number], { type: 'tool-call' }> {
  if (
    block.type !== 'tool-call' ||
    block.toolName !== 'workbench_switch_workspace' ||
    block.error ||
    !block.effects?.browserContextChanged
  )
    return false

  const result = block.result
  if (!isObject(result)) return false
  // 空间可组装（宪章 §2）：宽容解析工具结果里的空间值，站点绑定语义查 descriptor。
  const activeSpace = resolveWorkspaceSpaceKind((result as Record<string, unknown>)['activeSpace'])
  return !!activeSpace && isSiteBoundSpace(activeSpace)
}

/** 把 Desktop 工具协议翻译成 Workbench 产品可消费的激活事件 token。 */
export function resolveWorkbenchBrowserActivationToken(
  messages: readonly ChatMessage[]
): Nullable<string> {
  const activation = messages
    .flatMap((message) => message.blocks)
    .findLast(isBrowserWorkspaceActivationBlock)
  return toNullable(activation?.toolCallId)
}
