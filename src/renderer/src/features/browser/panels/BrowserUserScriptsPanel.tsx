import { type ChangeEvent, type ReactElement, useMemo, useRef, useState } from 'react'
import {
  ArrowDownIcon,
  ArrowsClockwiseIcon,
  ArrowUpIcon,
  BracketsCurlyIcon,
  PlayIcon,
  PlusIcon,
  TrashIcon,
  UploadSimpleIcon,
  WarningCircleIcon,
} from '@phosphor-icons/react'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { SegmentedControl } from '@velaros-ai/ui/primitives/forms/SegmentedControl'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'
import { isEmpty, toNullable } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'

import { useI18n } from '@/i18n/core/I18nContext'

import {
  type BrowserUserScriptEditorDraft,
  type BrowserUserScriptInjectionStatus,
  type BrowserUserScriptsPanelFilter,
  createBrowserUserScriptDraft,
  filterBrowserUserScripts,
  summarizeBrowserUserScriptRisk,
} from '../hooks/browserUserScriptsPanelModel'
import { useBrowserUserScriptsPanel } from '../hooks/useBrowserUserScriptsPanel'

import styles from '@/styles/features/browser/panels/BrowserUserScriptsPanel.module.css'

const BrowserUserScriptFileAccept = '.js,text/javascript,application/javascript'

interface BrowserUserScriptsPanelProps {
  sessionId: string
  currentUrl?: LooseOptional<string>
}

/** 正在编辑的脚本：匹配与排除规则按原文存着，保存时才拆成一条条（边打边拆会把回车吞掉）。 */
interface ScriptEditor {
  draft: BrowserUserScriptEditorDraft
  matchesText: string
  excludesText: string
  /** 打开时的那份：取消回到它，也拿它比出有没有改过。 */
  original: BrowserUserScriptEditorDraft
  baseline: string
}

function splitPatternLines(value: string): string[] {
  return value
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter((entry) => !!entry)
}

function openEditor(draft: BrowserUserScriptEditorDraft): ScriptEditor {
  const editor = {
    draft,
    matchesText: draft.matches.join('\n'),
    excludesText: draft.excludeMatches.join('\n'),
    original: draft,
  }
  return { ...editor, baseline: snapshotEditor(editor) }
}

function snapshotEditor(
  editor: Pick<ScriptEditor, 'draft' | 'matchesText' | 'excludesText'>
): string {
  return JSON.stringify([editor.draft, editor.matchesText, editor.excludesText])
}

/**
 * 「网页脚本」窗口：左边是脚本列表（总开关、按当前网站 / 全部 / 出错筛选、逐个启停），右边编辑选中的脚本或新建的。
 * 放在独立窗口里（portal 进去），确认框用这个窗口自己的。
 */
export function BrowserUserScriptsPanel({
  sessionId,
  currentUrl,
}: BrowserUserScriptsPanelProps): ReactElement {
  const { t } = useI18n()
  const controller = useBrowserUserScriptsPanel({ sessionId, currentUrl, enabled: true })
  const rootRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [filter, setFilter] = useState<BrowserUserScriptsPanelFilter>('current-site')
  const [editor, setEditor] = useState<Nullable<ScriptEditor>>(null)
  const [isEditorLoading, setIsEditorLoading] = useState(false)
  const [isEditorSaving, setIsEditorSaving] = useState(false)
  const [actionError, setActionError] = useState<Nullable<string>>(null)

  const activeUrl = controller.overview.currentUrl ?? ''
  const scripts = controller.overview.scripts
  const visibleScripts = useMemo(() => filterBrowserUserScripts(scripts, filter), [scripts, filter])
  const currentSiteCount = scripts.filter((script) => script.matchesCurrentUrl).length
  const errorCount = scripts.filter((script) => !!script.lastError).length
  const editingId = toNullable(editor?.draft.id)
  const editingScript = toNullable(scripts.find((script) => script.id === editingId))
  const dirty = !!editor && snapshotEditor(editor) !== editor.baseline

  // 在独立窗口里：确认框挂在这个窗口上
  const confirm = (message: string): boolean =>
    (rootRef.current?.ownerDocument.defaultView ?? window).confirm(message)

  const runAction = async (action: () => Promise<void> | void): Promise<void> => {
    setActionError(null)
    try {
      await action()
    } catch (error) {
      setActionError(AppError.getMessage(error))
    }
  }

  /** 换到另一份草稿之前：有没保存的改动先问一句。 */
  const leaveCurrentEditor = (): boolean =>
    !dirty || confirm(t('browser.userScriptsDiscardConfirm'))

  const handleImport = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    void runAction(async () => {
      await controller.importFile(file)
    })
  }

  const handleSelect = async (scriptId: string): Promise<void> => {
    if (scriptId === editingId || !leaveCurrentEditor()) return
    setActionError(null)
    setIsEditorLoading(true)
    try {
      setEditor(openEditor(await controller.loadScriptDraft(scriptId)))
    } catch (error) {
      setActionError(AppError.getMessage(error))
    } finally {
      setIsEditorLoading(false)
    }
  }

  const handleCreate = (): void => {
    if (!leaveCurrentEditor()) return
    setEditor(openEditor(createBrowserUserScriptDraft(activeUrl)))
  }

  const updateDraft = (patch: Partial<BrowserUserScriptEditorDraft>): void =>
    setEditor((current) => current && { ...current, draft: { ...current.draft, ...patch } })

  const draft = toNullable(editor?.draft)
  const matches = editor ? splitPatternLines(editor.matchesText) : []
  const editorRisk = draft ? summarizeBrowserUserScriptRisk({ matches, world: draft.world }) : null
  const canSave = !!draft?.name.trim() && !!draft.source.trim() && !isEmpty(matches)

  const handleSave = async (): Promise<void> => {
    if (!editor || !canSave) return

    setActionError(null)
    setIsEditorSaving(true)
    try {
      const saved: BrowserUserScriptEditorDraft = {
        ...editor.draft,
        matches,
        excludeMatches: splitPatternLines(editor.excludesText),
      }
      const id = await controller.saveScript(saved)
      setEditor(openEditor({ ...saved, id }))
    } catch (error) {
      setActionError(AppError.getMessage(error))
    } finally {
      setIsEditorSaving(false)
    }
  }

  const handleCancel = (): void => {
    if (!editor || !leaveCurrentEditor()) return
    // 新建的丢掉；已有的回到打开时的样子
    setEditor(editor.draft.id ? openEditor(editor.original) : null)
  }

  const handleDelete = (): void => {
    if (!editingScript) return
    if (!confirm(t('browser.userScriptsDeleteConfirm', { name: editingScript.name }))) return
    void runAction(async () => {
      await controller.deleteScript(editingScript.id)
      setEditor(null)
    })
  }

  const busy = !!editingScript && controller.busyScriptId === editingScript.id

  return (
    <div ref={rootRef} className={styles.window} aria-label={t('browser.userScripts')}>
      <header className={styles.header}>
        <div className={styles.titleStack}>
          <div className={styles.titleRow}>
            <BracketsCurlyIcon size={16} />
            <Text className={styles.title}>{t('browser.userScripts')}</Text>
          </div>
          <Text className={styles.meta} title={activeUrl}>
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
          <Button size="sm" variant="ghost" onClick={() => fileInputRef.current?.click()}>
            <UploadSimpleIcon size={14} />
            {t('browser.userScriptsImport')}
          </Button>
          <Button size="sm" variant="outline" onClick={handleCreate}>
            <PlusIcon size={14} />
            {t('browser.userScriptsCreate')}
          </Button>
          <IconButton
            label={t('common.refresh')}
            title={t('common.refresh')}
            size="icon-sm"
            variant="ghost"
            disabled={controller.isLoading}
            onClick={() => void runAction(controller.refresh)}
          >
            <ArrowsClockwiseIcon size={15} />
          </IconButton>
        </div>
      </header>

      <div className={styles.main}>
        <section className={styles.sidebar} aria-label={t('browser.userScripts')}>
          <div className={styles.globalRow}>
            <span className={styles.globalCopy}>
              <Text className={styles.globalTitle}>{t('browser.userScriptsGlobal')}</Text>
              <Text className={styles.hint}>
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
            className={styles.filters}
            value={filter}
            options={[
              {
                value: 'current-site',
                label: (
                  <>
                    <span>{t('browser.userScriptsCurrentSite')}</span>
                    <span className={styles.filterCount}>{currentSiteCount}</span>
                  </>
                ),
              },
              {
                value: 'all',
                label: (
                  <>
                    <span>{t('browser.userScriptsAll')}</span>
                    <span className={styles.filterCount}>{scripts.length}</span>
                  </>
                ),
              },
              {
                value: 'errors',
                label: (
                  <>
                    <span>{t('browser.userScriptsErrors')}</span>
                    <span className={styles.filterCount}>{errorCount}</span>
                  </>
                ),
              },
            ]}
            onChange={setFilter}
          />

          <div className={styles.list}>
            {!controller.isLoading && isEmpty(visibleScripts) && (
              <div className={styles.listEmpty}>
                <BracketsCurlyIcon size={22} />
                <Text>
                  {filter === 'current-site'
                    ? t('browser.userScriptsCurrentSiteEmpty')
                    : filter === 'errors'
                      ? t('browser.userScriptsErrorsEmpty')
                      : t('browser.userScriptsEmpty')}
                </Text>
              </div>
            )}
            <ul className={styles.items}>
              {visibleScripts.map((script) => {
                const risk = summarizeBrowserUserScriptRisk(script)
                const status = resolveScriptStatus({
                  globalEnabled: controller.overview.globalEnabled,
                  enabled: script.enabled,
                  matched: script.matchesCurrentUrl,
                  injectionStatus: script.injectionStatus,
                  hasError: !!script.lastError,
                })
                return (
                  <li
                    key={script.id}
                    className={styles.item}
                    data-selected={script.id === editingId}
                    data-enabled={script.enabled}
                  >
                    <button
                      type="button"
                      className={styles.itemMain}
                      disabled={isEditorLoading}
                      onClick={() => void handleSelect(script.id)}
                    >
                      <span className={styles.itemTitleRow}>
                        <Text className={styles.itemName}>{script.name}</Text>
                        {!!script.version && (
                          <span className={styles.versionBadge}>v{script.version}</span>
                        )}
                      </span>
                      <span className={styles.itemMetaRow}>
                        <span className={styles.statusBadge} data-status={status}>
                          {t(ScriptStatusLabelKeys[status])}
                        </span>
                        <span className={styles.originBadge}>
                          {t(ScriptOriginLabelKeys[script.origin])}
                        </span>
                        {(risk.mainWorld || risk.broadMatch) && (
                          <span
                            className={styles.riskBadge}
                            title={t('browser.userScriptsRiskHint')}
                          >
                            <WarningCircleIcon size={12} />
                            {t('browser.userScriptsRisk')}
                          </span>
                        )}
                      </span>
                      <Text className={styles.matchPattern} title={script.matches.join('\n')}>
                        {script.matches.join(', ')}
                      </Text>
                      {!!script.lastError && (
                        <Text className={styles.scriptError}>{script.lastError}</Text>
                      )}
                    </button>
                    <Switch
                      size="sm"
                      checked={script.enabled}
                      disabled={controller.busyScriptId === script.id}
                      aria-label={t('browser.userScriptsToggleScript', { name: script.name })}
                      onCheckedChange={(enabled) =>
                        void runAction(async () => controller.setScriptEnabled(script.id, enabled))
                      }
                    />
                  </li>
                )
              })}
            </ul>
          </div>
          <Text className={styles.reloadHint}>{t('browser.userScriptsReloadHint')}</Text>
        </section>

        <section className={styles.editor} aria-busy={isEditorLoading}>
          {!!(controller.error || actionError) && (
            <Text className={styles.error}>{actionError ?? controller.error}</Text>
          )}
          {!draft || !editor ? (
            <div className={styles.editorEmpty}>
              <BracketsCurlyIcon size={32} />
              <Text>{t('browser.userScriptsEditorEmpty')}</Text>
              <Button size="sm" variant="outline" onClick={handleCreate}>
                <PlusIcon size={14} />
                {t('browser.userScriptsCreate')}
              </Button>
            </div>
          ) : (
            <>
              <div className={styles.editorBody}>
                <div className={styles.editorHeading}>
                  <Text className={styles.editorTitle}>
                    {draft.id ? t('browser.userScriptsEdit') : t('browser.userScriptsCreate')}
                  </Text>
                  <Text className={styles.hint}>{t('browser.userScriptsEditorDescription')}</Text>
                </div>

                <div className={styles.fieldGrid}>
                  <div className={styles.field}>
                    <Label htmlFor="browser-user-script-name">
                      {t('browser.userScriptsFieldName')}
                    </Label>
                    <Input
                      id="browser-user-script-name"
                      size="sm"
                      value={draft.name}
                      onChange={(event) => updateDraft({ name: event.target.value })}
                    />
                  </div>
                  <div className={styles.field}>
                    <Label htmlFor="browser-user-script-version">
                      {t('browser.userScriptsFieldVersion')}
                    </Label>
                    <Input
                      id="browser-user-script-version"
                      size="sm"
                      value={draft.version}
                      onChange={(event) => updateDraft({ version: event.target.value })}
                    />
                  </div>
                </div>

                <div className={styles.field}>
                  <Label htmlFor="browser-user-script-description">
                    {t('browser.userScriptsFieldDescription')}
                  </Label>
                  <Input
                    id="browser-user-script-description"
                    size="sm"
                    value={draft.description}
                    onChange={(event) => updateDraft({ description: event.target.value })}
                  />
                </div>

                <div className={styles.fieldGrid}>
                  <div className={styles.field}>
                    <Label>{t('browser.userScriptsFieldRunAt')}</Label>
                    <SegmentedControl
                      ariaLabel={t('browser.userScriptsFieldRunAt')}
                      variant="subtle"
                      value={draft.runAt}
                      options={[
                        { value: 'document-start', label: 'start' },
                        { value: 'document-end', label: 'end' },
                        { value: 'document-idle', label: 'idle' },
                      ]}
                      onChange={(runAt) => updateDraft({ runAt })}
                    />
                  </div>
                  <div className={styles.field}>
                    <Label>{t('browser.userScriptsFieldWorld')}</Label>
                    <SegmentedControl
                      ariaLabel={t('browser.userScriptsFieldWorld')}
                      variant="subtle"
                      value={draft.world}
                      options={[
                        { value: 'isolated', label: t('browser.userScriptsWorldIsolated') },
                        { value: 'main', label: t('browser.userScriptsWorldMain') },
                      ]}
                      onChange={(world) => updateDraft({ world })}
                    />
                  </div>
                </div>

                <div className={styles.fieldGrid}>
                  <div className={styles.field}>
                    <Label htmlFor="browser-user-script-matches">
                      {t('browser.userScriptsFieldMatches')}
                    </Label>
                    <Textarea
                      id="browser-user-script-matches"
                      size="sm"
                      rows={3}
                      value={editor.matchesText}
                      placeholder="https://example.com/*"
                      spellCheck={false}
                      onChange={(event) =>
                        setEditor({ ...editor, matchesText: event.target.value })
                      }
                    />
                  </div>
                  <div className={styles.field}>
                    <Label htmlFor="browser-user-script-excludes">
                      {t('browser.userScriptsFieldExcludes')}
                    </Label>
                    <Textarea
                      id="browser-user-script-excludes"
                      size="sm"
                      rows={3}
                      value={editor.excludesText}
                      spellCheck={false}
                      onChange={(event) =>
                        setEditor({ ...editor, excludesText: event.target.value })
                      }
                    />
                  </div>
                </div>

                {!!(editorRisk?.mainWorld || editorRisk?.broadMatch) && (
                  <div className={styles.editorRisk}>
                    <WarningCircleIcon size={16} />
                    <Text>{t('browser.userScriptsEditorRisk')}</Text>
                  </div>
                )}

                <div className={styles.sourceField}>
                  <Label htmlFor="browser-user-script-source">
                    {t('browser.userScriptsFieldSource')}
                  </Label>
                  <Textarea
                    id="browser-user-script-source"
                    className={styles.sourceEditor}
                    size="sm"
                    spellCheck={false}
                    value={draft.source}
                    onChange={(event) => updateDraft({ source: event.target.value })}
                  />
                </div>

                <div className={styles.enabledRow}>
                  <span className={styles.globalCopy}>
                    <Text>{t('browser.userScriptsFieldEnabled')}</Text>
                    <Text className={styles.hint}>{t('browser.userScriptsFieldEnabledHint')}</Text>
                  </span>
                  <Switch
                    size="sm"
                    checked={draft.enabled}
                    onCheckedChange={(enabled) => updateDraft({ enabled })}
                  />
                </div>
              </div>

              <footer className={styles.editorFooter}>
                {!!editingScript && (
                  <div className={styles.scriptActions}>
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={
                        busy ||
                        !editingScript.matchesCurrentUrl ||
                        !editingScript.enabled ||
                        !controller.overview.globalEnabled
                      }
                      title={
                        !editingScript.matchesCurrentUrl
                          ? t('browser.userScriptsRunNowNotMatched')
                          : undefined
                      }
                      onClick={() =>
                        void runAction(async () => controller.runScriptNow(editingScript.id))
                      }
                    >
                      <PlayIcon size={13} />
                      {t('browser.userScriptsRunNow')}
                    </Button>
                    <IconButton
                      size="icon-sm"
                      variant="ghost"
                      label={t('browser.userScriptsMoveUp', { name: editingScript.name })}
                      disabled={busy || editingScript.position <= 0}
                      onClick={() =>
                        void runAction(async () => controller.moveScript(editingScript.id, 'up'))
                      }
                    >
                      <ArrowUpIcon size={13} />
                    </IconButton>
                    <IconButton
                      size="icon-sm"
                      variant="ghost"
                      label={t('browser.userScriptsMoveDown', { name: editingScript.name })}
                      disabled={busy || editingScript.position >= scripts.length - 1}
                      onClick={() =>
                        void runAction(async () => controller.moveScript(editingScript.id, 'down'))
                      }
                    >
                      <ArrowDownIcon size={13} />
                    </IconButton>
                    <IconButton
                      size="icon-sm"
                      variant="ghost"
                      label={t('browser.userScriptsDelete', { name: editingScript.name })}
                      disabled={busy}
                      onClick={handleDelete}
                    >
                      <TrashIcon size={13} />
                    </IconButton>
                  </div>
                )}
                <div className={styles.saveActions}>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isEditorSaving || (!!draft.id && !dirty)}
                    onClick={handleCancel}
                  >
                    {t('common.cancel')}
                  </Button>
                  <Button
                    size="sm"
                    disabled={isEditorSaving || !canSave || (!!draft.id && !dirty)}
                    onClick={() => void handleSave()}
                  >
                    {t('common.save')}
                  </Button>
                </div>
              </footer>
            </>
          )}
        </section>
      </div>
    </div>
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

const ScriptOriginLabelKeys = {
  agent: 'browser.userScriptsOriginAgent',
  imported: 'browser.userScriptsOriginImported',
  user: 'browser.userScriptsOriginUser',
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
  switch (options.injectionStatus) {
    case 'injected':
      return 'Injected'
    case 'skipped':
      return 'Skipped'
    default:
      return 'Ready'
  }
}
