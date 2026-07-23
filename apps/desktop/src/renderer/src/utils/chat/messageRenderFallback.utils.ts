/**
 * 消息渲染降级文本提取：富渲染（markdown/代码高亮/工具卡）失败时,把消息里的文本块
 * 原样捞出来给降级视图,保证「回答永远不会从屏幕上消失」。
 *
 * 铁律（docs/frontend/renderer-stale-chunk-selfheal.md）:内容神圣、装饰可弃——
 * 本函数是渲染链最后一道防线,必须零依赖、零懒加载、绝不抛错。
 */
import type { ChatMessage } from '@velaros/core/types'

export function extractMessageDegradedText(message: LooseOptional<ChatMessage>): string {
  try {
    if (!message?.blocks?.length) return ''

    return message.blocks
      .map((block) => (block.type === 'text' && typeof block.text === 'string' ? block.text : ''))
      .filter((text) => text.length > 0)
      .join('\n\n')
      .trim()
  } catch {
    return ''
  }
}
