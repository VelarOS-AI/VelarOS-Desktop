import { isObject, toNullable } from '@velaros/core'
import { WorkspaceSpaceKind } from '@velaros/core/constants/workspaceSpaces'
import type { ChatMessage } from '@velaros/core/types'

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
  return (
    isObject(result) &&
    (result as Record<string, unknown>)['activeSpace'] === WorkspaceSpaceKind.Browser
  )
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
