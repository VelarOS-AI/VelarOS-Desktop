import { type ReactElement, type ReactNode, useMemo } from 'react'
import { optionalWhenLazy } from '@velaros-ai/core'
import { Result } from '@velaros-ai/core/result'
import {
  type ConversationComposerPort,
  ConversationComposerPortProvider,
} from '@velaros-ai/ui/conversation/composer'

import { useGlobalMessage } from '@/contexts/GlobalMessageContext'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'
import { useCloudFeatureAccess } from '@/runtime/account/CloudAccountContext'

/**
 * desktop 侧的会话输入框端口实现（pass-5 composer 収口）：把包件壳深埋的环境能力绑到宿主——
 * 本地语音三件 IPC（`rendererIpc.settings.*`）、云特性开关（`useCloudFeatureAccess().experimentalFeatures`，
 * kernel 零商业逻辑）、composer 作用域提示（`globalMessage.warning/error`）。麦克风设置打开的失败 toast
 * 内聚到端口实现（原 `useChatMicrophoneSettingsAction` 行为）。
 *
 * 依赖 CloudAccountProvider + GlobalMessageProvider + I18nProvider 均在上层——故按工具渲染能力面的同款
 * 「渲染边界就近挂载」先例，在 composer 渲染面（`ChatSessionPaneSurface` / `ScheduledTaskComposerDialog`）就近包裹。
 */
export function DesktopConversationComposerPortProvider({
  children,
}: {
  children: ReactNode
}): ReactElement {
  const featureAccess = useCloudFeatureAccess()
  const message = useGlobalMessage()
  const { t } = useI18n()

  const port = useMemo<ConversationComposerPort>(
    () => ({
      transcribeLocalSpeech: (request) => rendererIpc.settings.transcribeLocalSpeech(request),
      requestMicrophonePermission: () => rendererIpc.settings.requestMicrophonePermission(),
      openMicrophoneSettings: async () => {
        try {
          Result.unwrap(await rendererIpc.settings.openMicrophoneSettings())
        } catch (error) {
          message.error({
            title: t('chat.voiceInputSettingsOpenFailed'),
            description: optionalWhenLazy(error instanceof Error, () => (error as Error).message),
          })
        }
      },
      experimentalFeaturesEnabled: featureAccess.experimentalFeatures,
      notify: {
        warning: (options) => message.warning(options),
        error: (options) => message.error(options),
      },
    }),
    [featureAccess.experimentalFeatures, message, t]
  )

  return <ConversationComposerPortProvider value={port}>{children}</ConversationComposerPortProvider>
}
