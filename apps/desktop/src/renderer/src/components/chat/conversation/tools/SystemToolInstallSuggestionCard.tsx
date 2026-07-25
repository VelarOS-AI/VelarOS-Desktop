import { SystemToolInstallSuggestionCard as SystemToolInstallSuggestionCardView } from '@velaros-ai/conversation-ui'
import type { ContentBlock } from '@velaros-ai/core/types'
import type { ReactElement } from 'react'

import { useSystemToolInstallSuggestionViewModel } from '@hooks/chat/messages/useSystemToolInstallSuggestionViewModel'

/**
 * SystemToolInstall 建议卡宿主容器（投影装配点）：调 `useSystemToolInstallSuggestionViewModel`
 * （rendererIpc.settings.installSystemTool + 全局提示）产出安装动作投影，注入包内纯渲染件。
 */
export function SystemToolInstallSuggestionCard({
  block,
}: {
  block: Extract<ContentBlock, { type: 'system-tool-install-suggestion' }>
}): ReactElement {
  const view = useSystemToolInstallSuggestionViewModel({ suggestion: block.suggestion })

  return <SystemToolInstallSuggestionCardView block={block} view={view} />
}
