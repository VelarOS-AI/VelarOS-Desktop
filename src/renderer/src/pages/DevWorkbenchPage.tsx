/**
 * Dev Console 路由页面；model 与 presentation 见 `@/features/devWorkbench`。
 */
import type { ReactElement } from 'react'

import {
  DevWorkbenchPageModelProvider,
  DevWorkbenchPagePresentation,
  type DevWorkbenchPageProps,
  useDevWorkbenchPageModel,
} from '@/features/devWorkbench'

export default function DevWorkbenchPage(props: DevWorkbenchPageProps): ReactElement {
  const model = useDevWorkbenchPageModel(props)
  return (
    <DevWorkbenchPageModelProvider model={model}>
      <DevWorkbenchPagePresentation />
    </DevWorkbenchPageModelProvider>
  )
}
