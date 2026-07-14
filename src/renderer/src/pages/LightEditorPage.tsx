import type { ReactElement } from 'react'

import {
  LightEditorPagePresentation,
  useLightEditorPageModel,
} from '@/features/workbench'

export function LightEditorPage(): ReactElement {
  const model = useLightEditorPageModel()
  return <LightEditorPagePresentation {...model} />
}
