import { type ChangeEvent, type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDownIcon,
  ArrowsClockwiseIcon,
  ArrowUpIcon,
  BracketsCurlyIcon,
  PencilSimpleIcon,
  PlayIcon,
  PlusIcon,
  TrashIcon,
  UploadSimpleIcon,
  WarningCircleIcon,
  XIcon,
} from '@phosphor-icons/react'
import { isEmpty } from '@velaros-ai/core'
import { AppError } from '@velaros-ai/core/error'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { SegmentedControl } from '@velaros-ai/ui/primitives/forms/SegmentedControl'
import { Select } from '@velaros-ai/ui/primitives/forms/Select'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'
import { Stack } from '@velaros-ai/ui/primitives/layout/Stack'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'

import { useI18n } from '@/i18n'

import {
  type BrowserUserScriptEditorDraft,
  type BrowserUserScriptInjectionStatus,
  type BrowserUserScriptsPanelFilter,
  createBrowserUserScriptDraft,
  filterBrowserUserScripts,
  summarizeBrowserUserScriptRisk,
} from '../../../../hooks/chat/browser/browserUserScriptsPanelModel'
import { useBrowserUserScriptsPanel } from '../../../../hooks/chat/browser/useBrowserUserScriptsPanel'

import styles from '../../../../styles/components/chat/browser/panels/BrowserUserScriptsPanel.module.css'

const BrowserUserScriptFileAccept = '.js,text/javascript,application/javascript'

interface BrowserUserScriptsPanelProps {
  sessionId: string
  currentUrl?: LooseOptional<string>
  isOpen: boolean
  onClose: () => void
}

function splitPatternLines(value: string): string[] {
  return value
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter((entry) => !!entry)
}

export function BrowserUserScriptsPanel({
  sessionId,
  currentUrl,
  isOpen,
  onClose,
}: BrowserUserScriptsPanelProps): Nullable<ReactElement> {
  const { t } = useI18n()
  const controller = useBrowserUserScriptsPanel({ sessionId, currentUrl, enabled: isOpen })
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [filter, setFilter] = useState<BrowserUserScriptsPanelFilter>('current-site')
  const [draft, setDraft] = useState<Nullable<BrowserUserScriptEditorDraft>>(null)
  const [isEditorLoading, setIsEditorLoading] = useState(false)
  const [isEditorSaving, setIsEditorSaving] = useState(false)
  const [actionError, setActionError] = useState<Nullable<string>>(null)

  const activeUrl = controller.overview.currentUrl ?? ''
  const visibleScripts = useMemo(
    () => filterBrowserUserScripts(controller.overview.scripts, filter),
    [controller.overview.scripts, filter]
  )
  const currentSiteCount = controller.overview.scripts.filter(
    (script) => script.matchesCurrentUrl
  ).length
  const errorCount = controller.overview.scripts.filter((script) => !!script.lastError).length
  const editorRisk = draft
    ? summarizeBrowserUserScriptRisk({ matches: draft.matches, world: draft.world })
    : null
  const canSaveDraft = !!draft?.name.trim() && !!draft.source.trim() && !isEmpty(draft.matches)

  useEffect(() => {
    if (!isOpen) {
      setDraft(null)
      setActionError(null)
    }
  }, [isOpen])

  const runAction = async (action: () => Promise<void> | void): Promise<void> => {
    setActionError(null)
    try {
      await action()
    } catch (error) {
      setActionError(AppError.getMessage(error))
    }
  }

  const handleImport = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    void runAction(async () => {
      await controller.importFile(file)
    })
  }

  const handleEdit = async (scriptId: string): Promise<void> => {
    setActionError(null)
    setIsEditorLoading(true)
    try {
      setDraft(await controller.loadScriptDraft(scriptId))
    } catch (error) {
      setActionError(AppError.getMessage(error))
    } finally {
      setIsEditorLoading(false)
    }
  }

  const handleSave = async (): Promise<void> => {
    if (!draft || !canSaveDraft) return

    setActionError(null)
    setIsEditorSaving(true)
    try {
      await controller.saveScript(draft)
      setDraft(null)
    } catch (error) {
      setActionError(AppError.getMessage(error))
    } finally {
      setIsEditorSaving(false)
    }
  }

  if (!isOpen) return null

  return (
    <aside className={styles.panel} aria-label={t('browser.userScripts')}>
      <header className={styles.header}>
        <div className={styles.titleStack}>
          <div className={styles.titleRow}>
            <BracketsCurlyIcon size={16} />
            <Text>{t('browser.userScripts')}</Text>
          </div>
          <Text className={styles.panelMeta} title={activeUrl}>
            {activeUrl || t('browser.userScriptsNoActivePage')}
          </Text>
        </div>
        <div className={styles.headerActions}>
          <input
            ref={fileInputRef}
            className={styles.hiddenInput}
            type="file"
            accept={BrowserUserScriptFileAccept}
            aria-label={t('browser.userScriptsImport')}
            onChange={handleImport}
          />
          <IconButton
            label={t('browser.userScriptsImport')}
            title={t('browser.userScriptsImport')}
            size="icon-sm"
            variant="ghost"
            onClick={() => fileInputRef.current?.click()}
          >
            <UploadSimpleIcon size={14} />
          </IconButton>
          <IconButton
            label={t('browser.userScriptsCreate')}
            title={t('browser.userScriptsCreate')}
            size="icon-sm"
            variant="ghost"
            onClick={() => setDraft(createBrowserUserScriptDraft(activeUrl))}
          >
            <PlusIcon size={14} />
          </IconButton>
          <IconButton
            label={t('common.refresh')}
            size="icon-sm"
            variant="ghost"
            disabled={controller.isLoading}
            onClick={() => void runAction(controller.refresh)}
          >
            <ArrowsClockwiseIcon size={14} />
          </IconButton>
          <IconButton label={t('common.close')} size="icon-sm" variant="ghost" onClick={onClose}>
            <XIcon size={14} />
          </IconButton>
        </div>
      </header>

      <div className={styles.globalRow}>
        <span className={styles.globalCopy}>
          <Text>{t('browser.userScriptsGlobal')}</Text>
          <Text className={styles.globalHint}>
            {controller.overview.globalEnabled
              ? t('browser.userScriptsGlobalEnabledHint')
              : t('browser.userScriptsGlobalDisabledHint')}
          </Text>
        </span>
        <Switch
          size="sm"
          checked={controller.overview.globalEnabled}
          disabled={controller.isLoading}
          onCheckedChange={(enabled) =>
            void runAction(async () => controller.setGlobalEnabled(enabled))
          }
        />
      </div>

      <SegmentedControl
        ariaLabel={t('browser.userScriptsFilter')}
        className={styles.tabs}
        value={filter}
        options={[
          {
            value: 'current-site',
            label: (
              <>
                <span>{t('browser.userScriptsCurrentSite')}</span>
                <span className={styles.tabCount}>{currentSiteCount}</span>
              </>
            ),
          },
          {
            value: 'all',
            label: (
              <>
                <span>{t('browser.userScriptsAll')}</span>
                <span className={styles.tabCount}>{controller.overview.scripts.length}</span>
              </>
            ),
          },
          {
            value: 'errors',
            label: (
              <>
                <span>{t('browser.userScriptsErrors')}</span>
                <span className={styles.tabCount}>{errorCount}</span>
              </>
            ),
          },
        ]}
        onChange={setFilter}
      />

      <div className={styles.body}>
        {!!(controller.error || actionError) && (
          <Text className={styles.error}>{actionError ?? controller.error}</Text>
        )}
        {controller.isLoading && <Text className={styles.muted}>…</Text>}
        {!controller.isLoading && visibleScripts.length === 0 && (
          <div className={styles.emptyState}>
            <BracketsCurlyIcon size={24} />
            <Text>
              {filter === 'current-site'
                ? t('browser.userScriptsCurrentSiteEmpty')
                : filter === 'errors'
                  ? t('browser.userScriptsErrorsEmpty')
                  : t('browser.userScriptsEmpty')}
            </Text>
          </div>
        )}

        <ul className={styles.list}>
          {visibleScripts.map((script) => {
            const busy = controller.busyScriptId === script.id
            const matched = script.matchesCurrentUrl
            const risk = summarizeBrowserUserScriptRisk(script)
            const status = resolveScriptStatus({
              globalEnabled: controller.overview.globalEnabled,
              enabled: script.enabled,
              matched,
              injectionStatus: script.injectionStatus,
              hasError: !!script.lastError,
            })

            return (
              <li key={script.id} className={styles.item} data-enabled={script.enabled}>
                <div className={styles.itemTopRow}>
                  <div className={styles.itemTitleStack}>
                    <div className={styles.itemTitleRow}>
                      <Text className={styles.itemName}>{script.name}</Text>
                      {!!script.version && (
                        <span className={styles.versionBadge}>v{script.version}</span>
                      )}
                    </div>
                    {!!script.description && (
                      <Text className={styles.itemDescription}>{script.description}</Text>
                    )}
                  </div>
                  <Switch
                    size="sm"
                    checked={script.enabled}
                    disabled={busy}
                    aria-label={t('browser.userScriptsToggleScript', { name: script.name })}
                    onCheckedChange={(enabled) =>
                      void runAction(async () => controller.setScriptEnabled(script.id, enabled))
                    }
                  />
                </div>

                <div className={styles.itemMetaRow}>
                  <span className={styles.statusBadge} data-status={status}>
                    {t(ScriptStatusLabelKeys[status])}
                  </span>
                  <span className={styles.originBadge}>
                    {script.origin === 'agent'
                      ? t('browser.userScriptsOriginAgent')
                      : script.origin === 'imported'
                        ? t('browser.userScriptsOriginImported')
                        : t('browser.userScriptsOriginUser')}
                  </span>
                  {(risk.mainWorld || risk.broadMatch) && (
                    <span className={styles.riskBadge} title={t('browser.userScriptsRiskHint')}>
                      <WarningCircleIcon size={12} />
                      {t('browser.userScriptsRisk')}
                    </span>
                  )}
                </div>

                <Text className={styles.matchPattern} title={script.matches.join('\n')}>
                  {script.matches.join(', ')}
                </Text>
                {!!script.lastError && (
                  <Text className={styles.scriptError}>{script.lastError}</Text>
                )}

                <div className={styles.itemActions}>
                  <IconButton
                    size="icon-sm"
                    variant="ghost"
                    label={t('browser.userScriptsMoveUp', { name: script.name })}
                    disabled={busy || script.position <= 0}
                    onClick={() =>
                      void runAction(async () => controller.moveScript(script.id, 'up'))
                    }
                  >
                    <ArrowUpIcon size={13} />
                  </IconButton>
                  <IconButton
                    size="icon-sm"
                    variant="ghost"
                    label={t('browser.userScriptsMoveDown', { name: script.name })}
                    disabled={busy || script.position >= controller.overview.scripts.length - 1}
                    onClick={() =>
                      void runAction(async () => controller.moveScript(script.id, 'down'))
                    }
                  >
                    <ArrowDownIcon size={13} />
                  </IconButton>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={
                      busy || !matched || !script.enabled || !controller.overview.globalEnabled
                    }
                    title={!matched ? t('browser.userScriptsRunNowNotMatched') : undefined}
                    onClick={() => void runAction(async () => controller.runScriptNow(script.id))}
                  >
                    <PlayIcon size={13} />
                    {t('browser.userScriptsRunNow')}
                  </Button>
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={busy || isEditorLoading}
                    onClick={() => void handleEdit(script.id)}
                  >
                    <PencilSimpleIcon size={13} />
                    {t('common.edit')}
                  </Button>
                  <IconButton
                    size="icon-sm"
                    variant="ghost"
                    label={t('browser.userScriptsDelete', { name: script.name })}
                    disabled={busy}
                    onClick={() => {
                      if (
                        !window.confirm(
                          t('browser.userScriptsDeleteConfirm', { name: script.name })
                        )
                      )
                        return
                      void runAction(async () => controller.deleteScript(script.id))
                    }}
                  >
                    <TrashIcon size={13} />
                  </IconButton>
                </div>
              </li>
            )
          })}
        </ul>

        <Text className={styles.reloadHint}>{t('browser.userScriptsReloadHint')}</Text>
      </div>

      <SettingsPanelDialog
        open={!!draft}
        onOpenChange={(open) => {
          if (!open && !isEditorSaving) setDraft(null)
        }}
        title={draft?.id ? t('browser.userScriptsEdit') : t('browser.userScriptsCreate')}
        description={t('browser.userScriptsEditorDescription')}
        chroming="soft"
        size="lg"
        footer={
          <>
            <Button
              variant="outline"
              size="sm"
              disabled={isEditorSaving}
              onClick={() => setDraft(null)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              size="sm"
              disabled={isEditorSaving || !canSaveDraft}
              onClick={() => void handleSave()}
            >
              {t('common.save')}
            </Button>
          </>
        }
      >
        {draft && (
          <Stack gap="lg" className={styles.editorFields}>
            <div className={styles.editorGrid}>
              <Stack gap="sm">
                <Label htmlFor="browser-user-script-name">
                  {t('browser.userScriptsFieldName')}
                </Label>
                <Input
                  id="browser-user-script-name"
                  size="sm"
                  value={draft.name}
                  onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                />
              </Stack>
              <Stack gap="sm">
                <Label htmlFor="browser-user-script-version">
                  {t('browser.userScriptsFieldVersion')}
                </Label>
                <Input
                  id="browser-user-script-version"
                  size="sm"
                  value={draft.version}
                  onChange={(event) => setDraft({ ...draft, version: event.target.value })}
                />
              </Stack>
            </div>

            <Stack gap="sm">
              <Label htmlFor="browser-user-script-description">
                {t('browser.userScriptsFieldDescription')}
              </Label>
              <Input
                id="browser-user-script-description"
                size="sm"
                value={draft.description}
                onChange={(event) => setDraft({ ...draft, description: event.target.value })}
              />
            </Stack>

            <div className={styles.editorGrid}>
              <Stack gap="sm">
                <Label htmlFor="browser-user-script-run-at">
                  {t('browser.userScriptsFieldRunAt')}
                </Label>
                <Select
                  id="browser-user-script-run-at"
                  size="sm"
                  value={draft.runAt}
                  options={[
                    { value: 'document-start', label: 'document-start' },
                    { value: 'document-end', label: 'document-end' },
                    { value: 'document-idle', label: 'document-idle' },
                  ]}
                  onChange={(runAt) => setDraft({ ...draft, runAt })}
                />
              </Stack>
              <Stack gap="sm">
                <Label htmlFor="browser-user-script-world">
                  {t('browser.userScriptsFieldWorld')}
                </Label>
                <Select
                  id="browser-user-script-world"
                  size="sm"
                  value={draft.world}
                  options={[
                    { value: 'isolated', label: t('browser.userScriptsWorldIsolated') },
                    { value: 'main', label: t('browser.userScriptsWorldMain') },
                  ]}
                  onChange={(world) => setDraft({ ...draft, world })}
                />
              </Stack>
            </div>

            <Stack gap="sm">
              <Label htmlFor="browser-user-script-matches">
                {t('browser.userScriptsFieldMatches')}
              </Label>
              <Textarea
                id="browser-user-script-matches"
                size="sm"
                rows={3}
                value={draft.matches.join('\n')}
                placeholder="https://example.com/*"
                onChange={(event) =>
                  setDraft({ ...draft, matches: splitPatternLines(event.target.value) })
                }
              />
            </Stack>

            <Stack gap="sm">
              <Label htmlFor="browser-user-script-excludes">
                {t('browser.userScriptsFieldExcludes')}
              </Label>
              <Textarea
                id="browser-user-script-excludes"
                size="sm"
                rows={2}
                value={draft.excludeMatches.join('\n')}
                onChange={(event) =>
                  setDraft({ ...draft, excludeMatches: splitPatternLines(event.target.value) })
                }
              />
            </Stack>

            {!!(editorRisk?.mainWorld || editorRisk?.broadMatch) && (
              <div className={styles.editorRisk}>
                <WarningCircleIcon size={16} />
                <Text>{t('browser.userScriptsEditorRisk')}</Text>
              </div>
            )}

            <Stack gap="sm">
              <Label htmlFor="browser-user-script-source">
                {t('browser.userScriptsFieldSource')}
              </Label>
              <Textarea
                id="browser-user-script-source"
                className={styles.sourceEditor}
                size="sm"
                rows={16}
                spellCheck={false}
                value={draft.source}
                onChange={(event) => setDraft({ ...draft, source: event.target.value })}
              />
            </Stack>

            <div className={styles.editorEnabledRow}>
              <span>
                <Text>{t('browser.userScriptsFieldEnabled')}</Text>
                <Text className={styles.globalHint}>
                  {t('browser.userScriptsFieldEnabledHint')}
                </Text>
              </span>
              <Switch
                size="sm"
                checked={draft.enabled}
                onCheckedChange={(enabled) => setDraft({ ...draft, enabled })}
              />
            </div>
          </Stack>
        )}
      </SettingsPanelDialog>
    </aside>
  )
}

type ScriptStatusLabel = 'Error' | 'Off' | 'Injected' | 'Skipped' | 'Ready' | 'NotMatched'

const ScriptStatusLabelKeys = {
  Error: 'browser.userScriptsStatusError',
  Off: 'browser.userScriptsStatusOff',
  Injected: 'browser.userScriptsStatusInjected',
  Skipped: 'browser.userScriptsStatusSkipped',
  Ready: 'browser.userScriptsStatusReady',
  NotMatched: 'browser.userScriptsStatusNotMatched',
} as const

function resolveScriptStatus(options: {
  globalEnabled: boolean
  enabled: boolean
  matched: boolean
  injectionStatus?: BrowserUserScriptInjectionStatus
  hasError: boolean
}): ScriptStatusLabel {
  if (options.hasError || options.injectionStatus === 'error') return 'Error'
  if (!options.globalEnabled || !options.enabled) return 'Off'
  if (!options.matched) return 'NotMatched'
  if (options.injectionStatus === 'injected') return 'Injected'
  if (options.injectionStatus === 'skipped') return 'Skipped'
  return 'Ready'
}
