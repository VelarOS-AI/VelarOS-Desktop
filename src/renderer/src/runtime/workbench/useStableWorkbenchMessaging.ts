import { useWorkbenchI18n } from '@velaros/workbench/i18n'

import { useLatest } from '@hooks/ahooks'
import { useGlobalMessage } from '@/contexts/GlobalMessageContext'

/** Desktop 通知宿主与 Workbench 本地化端口的组合适配器。 */
export function useStableWorkbenchMessageTranslate() {
  const i18n = useWorkbenchI18n()
  const message = useGlobalMessage()
  const messageLatest = useLatest(message)
  const tLatest = useLatest(i18n.t)
  return { ...i18n, messageLatest, tLatest }
}
