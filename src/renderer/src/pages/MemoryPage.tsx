import { type ReactElement } from 'react'

import { MemoryPagePresentation, useMemoryPageModel } from '@/features/memory'

export default function MemoryPage(): ReactElement {
  const model = useMemoryPageModel()
  return <MemoryPagePresentation {...model} />
}
