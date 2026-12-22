import { ArrowLeftIcon } from '@phosphor-icons/react/dist/csr/ArrowLeft'
import type { ReactElement, ReactNode } from 'react'
import { Streamdown } from 'streamdown'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@velaros-ai/ui/primitives/overlays/Dialog'

import styles from '@/styles/features/people/PeopleSurface.module.css'

interface PeopleProfileProps {
  name: string
  specialty: string
  description: string
  instructions: string
  tags: readonly string[]
  overview?: ReactNode
  avatar?: ReactNode
  actions: ReactNode
  backLabel: string
  onClose(): void
  onReturnFocus(): void
  body?: ReactNode
  children?: ReactNode
}

export function PeopleProfile({
  name,
  specialty,
  description,
  instructions,
  tags,
  overview,
  avatar,
  actions,
  backLabel,
  onClose,
  onReturnFocus,
  body,
  children,
}: PeopleProfileProps): ReactElement {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        className={styles.profilePanel}
        showClose={false}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onReturnFocus()
        }}
      >
        <header className={styles.profileHeader}>
          <div className={styles.profileToolbar}>
            <DialogClose asChild>
              <Button variant="ghost" size="sm" className={styles.back}>
                <ArrowLeftIcon size={16} aria-hidden="true" />
                {backLabel}
              </Button>
            </DialogClose>
            <div className={styles.profileActions}>{actions}</div>
          </div>
          <div className={styles.profileHeading}>
            {avatar}
            <div>
              <p>{specialty}</p>
              <DialogTitle className={styles.profileTitle}>{name}</DialogTitle>
            </div>
          </div>
          <DialogDescription className={styles.profileDescription}>{description}</DialogDescription>
          {!body && tags.length > 0 && (
            <div className={styles.tags}>
              {tags.map((tag) => (
                <span key={tag}>{tag}</span>
              ))}
            </div>
          )}
        </header>
        {!body && overview}
        {body ??
          (instructions.trim() && (
            <Streamdown mode="static" controls={false} className={styles.methodology}>
              {instructions}
            </Streamdown>
          ))}
        {children}
      </DialogContent>
    </Dialog>
  )
}
