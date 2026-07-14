import React from 'react'

import { Paragraph } from '@velaros/ui/primitives/display/Paragraph'

import styles from '@/styles/components/debug/toolRenders/richOutput/RichOutputToolRender.module.css'

export function RichOutputAnswerText({
  children,
}: {
  children: React.ReactNode
}): React.ReactElement {
  return (
    <Paragraph spacing="none" className={styles.answer}>
      {children}
    </Paragraph>
  )
}

export function RichOutputMutedText({
  children,
}: {
  children: React.ReactNode
}): React.ReactElement {
  return (
    <Paragraph spacing="none" className={styles.emptyState}>
      {children}
    </Paragraph>
  )
}

export function RichOutputItemDetailText({
  children,
}: {
  children: React.ReactNode
}): React.ReactElement {
  return (
    <Paragraph spacing="none" className={styles.itemDescription}>
      {children}
    </Paragraph>
  )
}
