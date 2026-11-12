// 能力详情按实际安装版本只读加载说明，关闭或切换后丢弃迟到回执。
import { useEffect, useState } from 'react'
import type { DesktopFeature } from '@velaros/ipc'

import { rendererIpc } from '@/ipc'

type InstructionsState =
  | { status: 'loading' }
  | { status: 'ready'; instructions: Nullable<string> }
  | { status: 'failed'; error: unknown }

export function useFeatureInstructions(feature: DesktopFeature) {
  const { id, generation } = feature
  const [attempt, setAttempt] = useState(0)
  const [state, setState] = useState<InstructionsState>({ status: 'loading' })
  useEffect(() => {
    if (!generation) {
      setState({ status: 'ready', instructions: null })
      return
    }
    let active = true
    setState({ status: 'loading' })
    void rendererIpc.settings.readFeatureInstructions({ id, generation }).then(
      (result) => {
        if (!active) return
        if (result.ok) setState({ status: 'ready', instructions: result.data })
        else setState({ status: 'failed', error: result.error })
      },
      (error: unknown) => {
        if (active) setState({ status: 'failed', error })
      }
    )
    return () => {
      active = false
    }
  }, [id, generation, attempt])
  return { state, retry: () => setAttempt((current) => current + 1) }
}
