import { BracketsCurlyIcon } from '@phosphor-icons/react/dist/csr/BracketsCurly'
import { KanbanIcon } from '@phosphor-icons/react/dist/csr/Kanban'
import { LightbulbIcon } from '@phosphor-icons/react/dist/csr/Lightbulb'
import { PenNibIcon } from '@phosphor-icons/react/dist/csr/PenNib'
import { ShieldCheckIcon } from '@phosphor-icons/react/dist/csr/ShieldCheck'
import { ChartPieSliceIcon } from '@phosphor-icons/react/dist/csr/ChartPieSlice'
import { BooksIcon } from '@phosphor-icons/react/dist/csr/Books'
import { FileTextIcon } from '@phosphor-icons/react/dist/csr/FileText'
import { BriefcaseIcon } from '@phosphor-icons/react/dist/csr/Briefcase'
import { GithubLogoIcon } from '@phosphor-icons/react/dist/csr/GithubLogo'
import { FolderOpenIcon } from '@phosphor-icons/react/dist/csr/FolderOpen'
import type { PersonTemplate } from '@velaros/ipc'
import type { ReactElement } from 'react'

import styles from '@/styles/features/people/PeopleSurface.module.css'

// 分类来自公开简历，未知岗位继续使用通用图标。
const specialties = new Map([
  ['组织协作', KanbanIcon],
  ['产品', LightbulbIcon],
  ['开发', BracketsCurlyIcon],
  ['设计', PenNibIcon],
  ['质量', ShieldCheckIcon],
  ['数据', ChartPieSliceIcon],
  ['研究', BooksIcon],
  ['内容', FileTextIcon],
])

export function SpecialtyIcon({ profile }: { profile: PersonTemplate }): ReactElement {
  const category = profile.categoryPath[0] ?? ''
  const Icon =
    profile.origin === 'github'
      ? GithubLogoIcon
      : profile.origin === 'local'
        ? FolderOpenIcon
        : (specialties.get(category) ?? BriefcaseIcon)
  return (
    <span className={styles.specialty} data-category={category}>
      <Icon size={25} weight="duotone" aria-hidden="true" />
    </span>
  )
}
