import type { ReactElement } from 'react'

import { useLightEditorPageModel } from '@/features/workbench/hooks/useLightEditorPageModel'
import { LightEditorPagePresentation } from '@/features/workbench/LightEditorPagePresentation'

export function LightEditorPage(): ReactElement {
  const model = useLightEditorPageModel()
  return <LightEditorPagePresentation {...model} />
}
