import { useEventListener, useMemoizedFn } from 'ahooks'

import { HTML_PREVIEW_PROMPT_EVENT } from '@velaros-ai/ui/conversation/html-preview/htmlPreviewConstants'
import { isString } from '@velaros-ai/velaros/core'

/** 组件事件只传递意图；提交、模式与失败保留统一由组合器负责。 */
export function useWidgetPromptBridge(enabled: boolean, onPrompt: (prompt: string) => void): void {
  const handleWidgetPrompt = useMemoizedFn((event: Event): void => {
    const prompt =
      event instanceof CustomEvent && isString(event.detail?.prompt)
        ? event.detail.prompt.trim()
        : ''
    if (prompt) onPrompt(prompt)
  })
  useEventListener(HTML_PREVIEW_PROMPT_EVENT, handleWidgetPrompt, { enable: enabled })
}
