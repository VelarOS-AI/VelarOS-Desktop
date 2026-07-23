/**
 * 桌面宠物常驻开关的视图模型：读主进程持久化状态，切换即召唤/收回。
 */
import { useEffect, useState } from 'react'

import { useMemoizedFn } from '@hooks/generic'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

interface UsePetWindowSettingsReturn {
  enabled: boolean
  onToggle: (enabled: boolean) => void
}

export function usePetWindowSettings(): UsePetWindowSettingsReturn {
  const { locale } = useI18n()
  const [enabled, setEnabled] = useState(false)

  useEffect(() => {
    void rendererIpc.app.getPetState().then((state) => setEnabled(state.enabled))
  }, [])

  const onToggle = useMemoizedFn((next: boolean): void => {
    setEnabled(next)
    if (next) {
      void rendererIpc.app.openPetWindow({ locale })
      return
    }
    void rendererIpc.app.petDismiss()
  })

  return { enabled, onToggle }
}
