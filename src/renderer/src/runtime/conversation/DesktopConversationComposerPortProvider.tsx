import { type ReactElement, type ReactNode, useMemo } from 'react'
import {
  type ConversationComposerPort,
  ConversationComposerPortProvider,
  emptyConversationComposerPort,
} from '@velaros-ai/ui/conversation/composer'

import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useCloudFeatureAccess } from '@/runtime/account/CloudAccountContext'

/**
 * desktop 侧的会话输入框端口实现（pass-5 composer 収口）：把包件壳深埋的环境能力绑到宿主——
 * 云特性开关（`useCloudFeatureAccess().experimentalFeatures`，kernel 零商业逻辑）与 composer 作用域提示
 * （`globalMessage.warning/error`）。语音输入已下线（输入框经 `features.voiceInput: false` 不显示麦克风），
 * 转写与麦克风三项沿用包内的空实现。
 *
 * 依赖 CloudAccountProvider + GlobalMessageProvider 均在上层——故按工具渲染能力面的同款
 * 「渲染边界就近挂载」先例，在 composer 渲染面（`ChatSessionPaneSurface` / `ScheduledTaskComposerDialog`）就近包裹。
 */
export function DesktopConversationComposerPortProvider({
  children,
}: {
  children: ReactNode
}): ReactElement {
  const featureAccess = useCloudFeatureAccess()
  const message = useGlobalMessage()

  const port = useMemo<ConversationComposerPort>(
    () => ({
      transcribeLocalSpeech: emptyConversationComposerPort.transcribeLocalSpeech,
      requestMicrophonePermission: emptyConversationComposerPort.requestMicrophonePermission,
      openMicrophoneSettings: emptyConversationComposerPort.openMicrophoneSettings,
      experimentalFeaturesEnabled: featureAccess.experimentalFeatures,
      notify: {
        warning: (options) => message.warning(options),
        error: (options) => message.error(options),
      },
    }),
    [featureAccess.experimentalFeatures, message]
  )

  return <ConversationComposerPortProvider value={port}>{children}</ConversationComposerPortProvider>
}
