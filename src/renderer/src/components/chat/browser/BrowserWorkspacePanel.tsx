import React, { useCallback, useEffect, useMemo, useState } from 'react'
import { AppError } from '@shared/error'
import { Result } from '@shared/result'
import type {
  BrowserRecipeSkeletonPreview,
  BrowserWorkspaceArtifactListItem,
  BrowserWorkspaceArtifactsOverview,
} from '@shared/types'
import { Badge, Button, Input } from '@/components/ui'
import { useSessionWorkspace } from '@/hooks/workspace/useSessionWorkspace'
import { useI18n } from '@/i18n'
import styles from '@/styles/BrowserWorkspacePanel.module.css'

interface BrowserWorkspacePanelProps {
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

function getPathTail(path: string): string {
  const segments = path.split('/').filter(Boolean)
  return segments.length <= 3 ? path : `.../${segments.slice(-3).join('/')}`
}

function getArtifactKindKey(kind: BrowserWorkspaceArtifactListItem['kind']) {
  switch (kind) {
    case 'page':
      return 'browser.artifactKindPage'
    case 'recipe':
      return 'browser.artifactKindRecipe'
    case 'extract':
      return 'browser.artifactKindExtract'
    case 'note':
      return 'browser.artifactKindNote'
    case 'run':
      return 'browser.artifactKindRun'
  }
}

export function BrowserWorkspacePanel({
  sessionId,
  refreshKey,
  disabled = false,
  onSubmitBrowserPrompt,
}: BrowserWorkspacePanelProps): React.ReactElement {
  const { t } = useI18n()
  const { overview, isLoading, error, refresh } = useSessionWorkspace(sessionId, refreshKey)
  const [url, setUrl] = useState('')
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [artifactsOverview, setArtifactsOverview] =
    useState<BrowserWorkspaceArtifactsOverview | null>(null)
  const [isLoadingArtifacts, setIsLoadingArtifacts] = useState(false)
  const [artifactError, setArtifactError] = useState<string | null>(null)
  const [recipePreview, setRecipePreview] = useState<BrowserRecipeSkeletonPreview | null>(null)
  const [recipeInputValues, setRecipeInputValues] = useState<Record<string, string>>({})
  const [isLoadingRecipe, setIsLoadingRecipe] = useState(false)
  const [recipeError, setRecipeError] = useState<string | null>(null)
  const browserContext = overview?.browserSiteContext ?? null
  const siteLabel = useMemo(
    () => (browserContext ? getSiteLabel(browserContext.url) : null),
    [browserContext]
  )
  const workspaceLabel = browserContext ? getPathTail(browserContext.workspaceRoot) : null
  const trimmedUrl = url.trim()
  const canSubmit = !disabled && !isSubmitting && trimmedUrl.length > 0
  const canControlPage = !disabled && !isSubmitting && !!browserContext
  const canLeave = !disabled && !isSubmitting && !!browserContext
  const artifacts = artifactsOverview?.artifacts.filter((artifact) => artifact.type === 'file') ?? []

  const loadArtifacts = useCallback(async (): Promise<void> => {
    if (!browserContext) {
      setArtifactsOverview(null)
      setArtifactError(null)
      setRecipePreview(null)
      setRecipeInputValues({})
      setRecipeError(null)
      return
    }

    setIsLoadingArtifacts(true)
    setArtifactError(null)

    try {
      const nextOverview = Result.unwrap(
        await window.api.getBrowserWorkspaceArtifacts(sessionId, {
          limit: 80,
        })
      )
      setArtifactsOverview(nextOverview)
    } catch (err) {
      setArtifactError(AppError.from(err).message)
    } finally {
      setIsLoadingArtifacts(false)
    }
  }, [browserContext?.url, browserContext?.workspaceRoot, sessionId])

  useEffect(() => {
    void loadArtifacts()
  }, [loadArtifacts, refreshKey])

  async function submitBrowserPrompt(prompt: string): Promise<boolean> {
    setIsSubmitting(true)

    try {
      const didSubmit = await onSubmitBrowserPrompt(prompt)
      if (didSubmit) {
        await refresh()
      }
      return didSubmit
    } finally {
      setIsSubmitting(false)
    }
  }

  async function handleOpen(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()

    if (!canSubmit) {
      return
    }

    const didSubmit = await submitBrowserPrompt(t('browser.openPrompt', { url: trimmedUrl }))
    if (didSubmit) {
      setUrl('')
    }
  }

  async function handleLeave(): Promise<void> {
    if (!canLeave) {
      return
    }

    await submitBrowserPrompt(t('browser.leavePrompt'))
  }

  async function handleRefresh(): Promise<void> {
    await refresh()
    await loadArtifacts()
  }

  async function handleShowPage(): Promise<void> {
    if (!canControlPage) {
      return
    }

    await submitBrowserPrompt(t('browser.showPagePrompt'))
  }

  async function handleHidePage(): Promise<void> {
    if (!canControlPage) {
      return
    }

    await submitBrowserPrompt(t('browser.hidePagePrompt'))
  }

  async function handleSaveSnapshot(): Promise<void> {
    if (!canControlPage) {
      return
    }

    await submitBrowserPrompt(t('browser.saveSnapshotPrompt'))
  }

  async function handleGenerateRecipe(): Promise<void> {
    if (!canControlPage) {
      return
    }

    await submitBrowserPrompt(t('browser.generateRecipePrompt'))
  }

  async function handleReadArtifact(artifact: BrowserWorkspaceArtifactListItem): Promise<void> {
    await submitBrowserPrompt(t('browser.readArtifactPrompt', { path: artifact.relativePath }))
  }

  async function handleRunRecipe(artifact: BrowserWorkspaceArtifactListItem): Promise<void> {
    setIsLoadingRecipe(true)
    setRecipeError(null)

    try {
      const preview = Result.unwrap(
        await window.api.getBrowserRecipeSkeletonPreview(sessionId, artifact.relativePath)
      )
      setRecipePreview(preview)
      setRecipeInputValues(
        Object.fromEntries(preview.inputs.map((input) => [input.name, '']))
      )
    } catch (err) {
      setRecipeError(AppError.from(err).message)
    } finally {
      setIsLoadingRecipe(false)
    }
  }

  async function handleSubmitRecipe(event: React.FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault()

    if (!recipePreview || disabled || isSubmitting) {
      return
    }

    const missingInputs = recipePreview.inputs
      .filter((input) => input.required && (recipeInputValues[input.name] ?? '').trim().length === 0)
      .map((input) => input.label || input.name)

    if (missingInputs.length) {
      setRecipeError(t('browser.recipeMissingInputs', { names: missingInputs.join(', ') }))
      return
    }

    const inputs = Object.fromEntries(
      recipePreview.inputs
        .map((input) => [input.name, (recipeInputValues[input.name] ?? '').trim()] as const)
        .filter(([, value], index) => value.length > 0 || recipePreview.inputs[index]?.required)
    )
    const didSubmit = await submitBrowserPrompt(
      t('browser.runRecipeWithInputsPrompt', {
        path: recipePreview.path,
        inputs: JSON.stringify(inputs, null, 2),
      })
    )

    if (didSubmit) {
      setRecipePreview(null)
      setRecipeInputValues({})
      setRecipeError(null)
    }
  }

  function handleCancelRecipe(): void {
    setRecipePreview(null)
    setRecipeInputValues({})
    setRecipeError(null)
  }

  return (
    <section className={styles.root} aria-label={t('browser.panelTitle')}>
      <div className={styles.header}>
        <div>
          <p className={styles.kicker}>{t('browser.panelSubtitle')}</p>
          <h2 className={styles.title}>{t('browser.panelTitle')}</h2>
        </div>
        <Badge variant={browserContext ? 'default' : 'secondary'}>
          {browserContext ? t('browser.active') : t('browser.inactive')}
        </Badge>
      </div>

      <form className={styles.openForm} onSubmit={(event) => void handleOpen(event)}>
        <Input
          size="sm"
          value={url}
          placeholder={t('browser.urlPlaceholder')}
          disabled={disabled || isSubmitting}
          onChange={(event) => setUrl(event.currentTarget.value)}
        />
        <Button type="submit" size="sm" disabled={!canSubmit}>
          {isSubmitting ? t('browser.submitting') : t('browser.open')}
        </Button>
      </form>

      <div className={styles.statusCard}>
        {browserContext ? (
          <>
            <div className={styles.statusRow}>
              <span>{t('browser.currentSite')}</span>
              <strong title={browserContext.url}>{siteLabel}</strong>
            </div>
            <div className={styles.statusRow}>
              <span>{t('browser.workspaceRoot')}</span>
              <strong title={browserContext.workspaceRoot}>{workspaceLabel}</strong>
            </div>
          </>
        ) : (
          <p className={styles.emptyHint}>{t('browser.emptyHint')}</p>
        )}
      </div>

      <div className={styles.artifactsCard}>
        <div className={styles.artifactsHeader}>
          <span>{t('browser.artifacts')}</span>
          {(isLoadingArtifacts || isLoadingRecipe) && (
            <small>
              {isLoadingRecipe ? t('browser.recipePreviewLoading') : t('browser.artifactsLoading')}
            </small>
          )}
        </div>
        {artifactError && <p className={styles.errorText}>{artifactError}</p>}
        {recipeError && <p className={styles.errorText}>{recipeError}</p>}
        {recipePreview && (
          <form className={styles.recipeForm} onSubmit={(event) => void handleSubmitRecipe(event)}>
            <div className={styles.recipeHeader}>
              <span>{t('browser.recipeSelected')}</span>
              <strong title={recipePreview.path}>{recipePreview.title || recipePreview.path}</strong>
            </div>
            <p className={styles.recipeSummary}>{recipePreview.summary}</p>
            <div className={styles.recipeInputs}>
              <span>{t('browser.recipeInputs')}</span>
              {recipePreview.inputs.length === 0 ? (
                <p className={styles.emptyHint}>{t('browser.recipeNoInputs')}</p>
              ) : (
                recipePreview.inputs.map((input) => (
                  <label className={styles.recipeInput} key={input.name}>
                    <span>
                      {input.label}
                      {input.required && <em>{t('browser.recipeRequired')}</em>}
                    </span>
                    <Input
                      size="sm"
                      type={input.type === 'password' ? 'password' : 'text'}
                      value={recipeInputValues[input.name] ?? ''}
                      placeholder={t('browser.recipeInputPlaceholder', {
                        label: input.label || input.name,
                      })}
                      disabled={disabled || isSubmitting}
                      onChange={(event) => {
                        const nextValue = event.currentTarget.value
                        setRecipeInputValues((values) => ({
                          ...values,
                          [input.name]: nextValue,
                        }))
                      }}
                    />
                  </label>
                ))
              )}
            </div>
            <div className={styles.recipeActions}>
              <Button type="submit" size="sm" disabled={disabled || isSubmitting}>
                {t('browser.recipeRun')}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={isSubmitting}
                onClick={handleCancelRecipe}
              >
                {t('browser.recipeCancel')}
              </Button>
            </div>
          </form>
        )}
        {!artifactError && artifacts.length === 0 ? (
          <p className={styles.emptyHint}>{t('browser.artifactsEmpty')}</p>
        ) : (
          <div className={styles.artifactList}>
            {artifacts.slice(0, 10).map((artifact) => (
              <div className={styles.artifactItem} key={artifact.relativePath}>
                <div className={styles.artifactMeta}>
                  <Badge variant="outline">{t(getArtifactKindKey(artifact.kind))}</Badge>
                  <strong title={artifact.relativePath}>{artifact.name}</strong>
                </div>
                <div className={styles.artifactActions}>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={disabled || isSubmitting}
                    onClick={() => void handleReadArtifact(artifact)}
                  >
                    {t('browser.artifactOpen')}
                  </Button>
                  {artifact.kind === 'recipe' && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={disabled || isSubmitting}
                      onClick={() => void handleRunRecipe(artifact)}
                    >
                      {t('browser.artifactRun')}
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      <div className={styles.actions}>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isLoading || isSubmitting}
          onClick={() => void handleRefresh()}
        >
          {t('browser.refresh')}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!canControlPage}
          onClick={() => void handleSaveSnapshot()}
        >
          {t('browser.saveSnapshot')}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!canControlPage}
          onClick={() => void handleGenerateRecipe()}
        >
          {t('browser.generateRecipe')}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={!canControlPage}
          onClick={() => void handleShowPage()}
        >
          {t('browser.showPage')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!canControlPage}
          onClick={() => void handleHidePage()}
        >
          {t('browser.hidePage')}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!canLeave}
          onClick={() => void handleLeave()}
        >
          {t('browser.leave')}
        </Button>
      </div>

      {error && <p className={styles.errorText}>{error}</p>}
    </section>
  )
}
