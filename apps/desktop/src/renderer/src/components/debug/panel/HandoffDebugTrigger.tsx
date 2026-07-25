import { type ReactElement, useState } from 'react'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'

import { forceArmHandoffSuggestionForActiveSession } from '@hooks/chat/runtime/hooks/useChat/useChatHandoffSuggestion'
import { useI18n } from '@/i18n'

/**
 * 调试入口：一键在当前活跃会话弹出「会话转交」建议卡，绕过压缩降级判定，
 * 便于验证批准（转交新会话续跑）/ 拒绝（冷却重播）整条链路。
 */
export function HandoffDebugTrigger(): ReactElement {
  const { t, locale } = useI18n()
  const [armed, setArmed] = useState(false)

  return (
    <div style={{ marginBottom: 8 }}>
      <Button
        size="sm"
        variant="ghost"
        onClick={() => {
          const ok = forceArmHandoffSuggestionForActiveSession(locale)
          setArmed(ok)
        }}
      >
        {armed ? t('debug.armHandoffSuggestionDone') : t('debug.armHandoffSuggestion')}
      </Button>
    </div>
  )
}
