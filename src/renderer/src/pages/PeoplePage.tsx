// 人才页面只组合只读简历目录，不接入原工作台会话组。
import type { ReactElement } from 'react'

import { PeopleSurface } from '@/features/people/PeopleSurface'

export default function PeoplePage(): ReactElement {
  return <PeopleSurface />
}
