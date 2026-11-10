// 团队路由只组合组织表面与共用执行界面。
import type { ComponentProps, ReactElement } from 'react'

import { TeamsSurface } from '@/features/teams/TeamsSurface'

export default function TeamsPage(props: ComponentProps<typeof TeamsSurface>): ReactElement {
  return <TeamsSurface {...props} />
}
