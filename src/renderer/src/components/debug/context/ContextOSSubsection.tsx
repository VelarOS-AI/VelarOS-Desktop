import type { ReactElement, ReactNode } from 'react'

import shellStyles from '@/styles/components/debug/panel/DebugPanelShell.module.css'

interface ContextOSSubsectionProps {
  title: string
  children: ReactNode
}

export function ContextOSSubsection({ title, children }: ContextOSSubsectionProps): ReactElement {
  return (
    <div className={shellStyles.networkSubsection}>
      <div className={shellStyles.networkSubsectionTitle}>{title}</div>
      {children}
    </div>
  )
}
