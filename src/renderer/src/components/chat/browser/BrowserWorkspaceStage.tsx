import React, { useCallback, useEffect, useRef, useState } from 'react'
import { Result } from '@shared/result'
import { AppError } from '@shared/error'
import { Badge, Button } from '@/components/ui'
import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'
import { useI18n } from '@/i18n'
import styles from '@/styles/BrowserWorkspaceStage.module.css'

interface BrowserWorkspaceStageProps {
  sessionId: string
  refreshKey?: number
  disabled?: boolean
  onSubmitBrowserPrompt: (prompt: string) => Promise<boolean> | boolean
}

function getSiteLabel(url: string): string {
  try {
    return new URL(url).origin
  } catch {
    return url
  }
}

export function BrowserWorkspaceStage({
  sessionId,
  refreshKey,
  disabled = false,
  onSubmitBrowserPrompt,
}: BrowserWorkspaceStageProps): React.ReactElement {
  const { t } = useI18n()
  const { overview, refresh } = useSessionWorkspace(sessionId, refreshKey)
  const viewportRef = useRef<HTMLDivElement | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [presentationError, setPresentationError] = useState<string | null>(null)
  const browserContext = overview?.browserSiteContext ?? null

  const attachBrowserPage = useCallback(async (): Promise<void> => {
    const element = viewportRef.current
    if (!browserContext || !element) {
      return
    }

    const rect = element.getBoundingClientRect()
    if (rect.width < 240 || rect.height < 180) {
      return
    }

    try {
      Result.unwrap(
        await window.api.attachBrowserPage(sessionId, {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        })
      )
      setPresentationError(null)
    } catch (err) {
      setPresentationError(AppError.from(err).message)
    }
  }, [browserContext?.url, browserContext?.workspaceRoot, sessionId])

  useEffect(() => {
    const element = viewportRef.current
    if (!browserContext || !element) {
      return
    }

    void attachBrowserPage()
    const resizeObserver = new ResizeObserver(() => {
      void attachBrowserPage()
    })
    resizeObserver.observe(element)
    window.addEventListener('resize', attachBrowserPage)

    return () => {
      resizeObserver.disconnect()
      window.removeEventListener('resize', attachBrowserPage)
      void window.api.detachBrowserPage(sessionId)
    }
  }, [attachBrowserPage, browserContext?.url, browserContext?.workspaceRoot, sessionId])

  async function submitBrowserPrompt(prompt: string): Promise<void> {
    setIsSubmitting(true)

    try {
      const didSubmit = await onSubmitBrowserPrompt(prompt)
      if (didSubmit) {
        await refresh()
        await attachBrowserPage()
      }
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <section className={styles.root} aria-label={t('browser.stageTitle')}>
      <header className={styles.header}>
        <div className={styles.titleGroup}>
          <p>{t('browser.stageSubtitle')}</p>
          <h2>{browserContext ? getSiteLabel(browserContext.url) : t('browser.stageTitle')}</h2>
        </div>
        <div className={styles.headerActions}>
          <Badge variant={browserContext ? 'default' : 'secondary'}>
            {browserContext ? t('browser.active') : t('browser.inactive')}
          </Badge>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || isSubmitting || !browserContext}
            onClick={() => void submitBrowserPrompt(t('browser.saveSnapshotPrompt'))}
          >
            {t('browser.saveSnapshot')}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={disabled || isSubmitting || !browserContext}
            onClick={() => void submitBrowserPrompt(t('browser.generateRecipePrompt'))}
          >
            {t('browser.generateRecipe')}
          </Button>
        </div>
      </header>

      <div className={styles.viewportShell}>
        <div ref={viewportRef} className={styles.viewportMount}>
          <div className={styles.fallback}>
            <span>{t('browser.stageLoading')}</span>
            {presentationError && <p>{presentationError}</p>}
          </div>
        </div>
      </div>
    </section>
  )
}
