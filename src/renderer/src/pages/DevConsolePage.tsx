/**
 * Dev Console 路由页面；model 与 presentation 见 `@/features/devConsole`。
 */
import type { ReactElement } from 'react'
import {
  DevConsolePageModelProvider,
  DevConsolePagePresentation,
  useDevConsolePageModel,
  type DevConsolePageProps,
} from '@/features/devConsole'

export default function DevConsolePage(props: DevConsolePageProps): ReactElement {
  const model = useDevConsolePageModel(props)
  return (
    <DevConsolePageModelProvider model={model}>
      <DevConsolePagePresentation />
    </DevConsolePageModelProvider>
  )
}
