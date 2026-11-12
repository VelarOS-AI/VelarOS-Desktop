import { type ChangeEvent, type ReactElement, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownIcon } from '@phosphor-icons/react/dist/csr/ArrowDown'
import { ArrowsClockwiseIcon } from '@phosphor-icons/react/dist/csr/ArrowsClockwise'
import { ArrowUpIcon } from '@phosphor-icons/react/dist/csr/ArrowUp'
import { BracketsCurlyIcon } from '@phosphor-icons/react/dist/csr/BracketsCurly'
import { PlayIcon } from '@phosphor-icons/react/dist/csr/Play'
import { PlusIcon } from '@phosphor-icons/react/dist/csr/Plus'
import { TrashIcon } from '@phosphor-icons/react/dist/csr/Trash'
import { UploadSimpleIcon } from '@phosphor-icons/react/dist/csr/UploadSimple'
import { WarningCircleIcon } from '@phosphor-icons/react/dist/csr/WarningCircle'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Label } from '@velaros-ai/ui/primitives/display/Label'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { SegmentedControl } from '@velaros-ai/ui/primitives/forms/SegmentedControl'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { Textarea } from '@velaros-ai/ui/primitives/forms/Textarea'
import { isEmpty, Log, toNullable } from '@velaros-ai/velaros/core'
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

/** 规则行只在表单中保留原文，提交时才拆分。 */
interface ScriptEditorForm extends Omit<
  BrowserUserScriptEditorDraft,
  'id' | 'matches' | 'excludeMatches'
> {
  matchesText: string
  excludesText: string
}

interface ScriptEditor {
  identity: symbol
  id: Nullable<string>
  form: ScriptEditorForm
  /** 最近一次成功提交的输入快照；不冒充 Platform 规范化后的磁盘字节。 */
  baseline: ScriptEditorForm
}

interface ScriptEditorState {
  editor: Nullable<ScriptEditor>
  readRequest: Nullable<symbol>
  error: Nullable<string>
}

const InitialEditorState: ScriptEditorState = { editor: null, readRequest: null, error: null }
const log = Log.tag('BrowserUserScriptsPanel')

function splitPatternLines(value: string): string[] {
  return value
    .split(/[\n,]/)
    .map((entry) => entry.trim())
    .filter((entry) => !!entry)
}

function openEditor(draft: BrowserUserScriptEditorDraft): ScriptEditor {
  const { id, matches, excludeMatches, ...fields } = draft
  const form = {
    ...fields,
    matchesText: matches.join('\n'),
    excludesText: excludeMatches.join('\n'),
  }
  return { identity: Symbol('editor'), id: toNullable(id), form, baseline: form }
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
  const controller = useBrowserUserScriptsPanel({ sessionId, currentUrl })
  const rootRef = useRef<HTMLDivElement>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)
  const [filter, setFilter] = useState<BrowserUserScriptsPanelFilter>('current-site')
  const [editorState, setEditorState] = useState(InitialEditorState)
  const [pendingSaves, setPendingSaves] = useState<ReadonlySet<symbol>>(() => new Set())
  const [actionState, setActionState] =
    useState<Nullable<{ request: symbol; error: Nullable<string> }>>(null)
  const mounted = useRef(true)
  const editor = editorState.editor
  const isEditorLoading = editorState.readRequest !== null
  const isEditorSaving = !!editor && pendingSaves.has(editor.identity)

  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => {
    setEditorState(InitialEditorState)
    setActionState(null)
  }, [sessionId])

  const activeUrl = controller.overview.currentUrl ?? ''
  const scripts = controller.overview.scripts
  const visibleScripts = useMemo(() => filterBrowserUserScripts(scripts, filter), [scripts, filter])
  const currentSiteCount = scripts.filter((script) => script.matchesCurrentUrl).length
  const errorCount = scripts.filter((script) => !!script.lastError).length
  const editingId = toNullable(editor?.id)
  const editingScript = toNullable(scripts.find((script) => script.id === editingId))
  const dirty =
    !!editor &&
    Object.entries(editor.form).some(
      ([field, value]) => value !== editor.baseline[field as keyof ScriptEditorForm]
    )
  const displayedError = editorState.error ?? actionState?.error ?? controller.error

  // 在独立窗口里：确认框挂在这个窗口上
  const confirm = (message: string): boolean =>
    (rootRef.current?.ownerDocument.defaultView ?? window).confirm(message)

  const runAction = async (action: () => Promise<void> | void): Promise<void> => {
    const request = Symbol('action')
    setActionState({ request, error: null })
    try {
      await action()
    } catch (error) {
      log.caught('Browser user script action failed', error)
      if (mounted.current)
        setActionState((current) =>
          current?.request === request ? { request, error: AppError.getMessage(error) } : current
        )
    }
  }

  /** 换到另一份草稿之前：有没保存的改动先问一句。 */
  const leaveCurrentEditor = (): boolean =>
    !dirty || confirm(t('browser.userScriptsDiscardConfirm'))

  const handleImport = (event: ChangeEvent<HTMLInputElement>): void => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return

    void runAction(() => controller.importFile(file))
  }

  const handleSelect = async (scriptId: string): Promise<void> => {
    if (scriptId === editingId || !leaveCurrentEditor()) return
    const readRequest = Symbol(scriptId)
    setEditorState((current) => ({ ...current, readRequest, error: null }))
    try {
      const loaded = openEditor(await controller.loadScriptDraft(scriptId))
      if (mounted.current)
        setEditorState((current) =>
          current.readRequest === readRequest
            ? { editor: loaded, readRequest: null, error: null }
            : current
        )
    } catch (error) {
      log.caught('Failed to read browser user script', error)
      if (mounted.current)
        setEditorState((current) =>
          current.readRequest === readRequest
            ? { ...current, readRequest: null, error: AppError.getMessage(error) }
            : current
        )
    }
  }

  const handleCreate = (): void => {
    if (!leaveCurrentEditor()) return
    setEditorState({
      editor: openEditor(createBrowserUserScriptDraft(activeUrl)),
      readRequest: null,
      error: null,
    })
  }

  const updateDraft = (patch: Partial<ScriptEditorForm>): void =>
    setEditorState((current) =>
      current.editor
        ? {
            editor: { ...current.editor, form: { ...current.editor.form, ...patch } },
            readRequest: null,
            error: null,
          }
        : current
    )

  const draft = toNullable(editor?.form)
  const matches = draft ? splitPatternLines(draft.matchesText) : []
  const editorRisk = draft ? summarizeBrowserUserScriptRisk({ matches, world: draft.world }) : null
  const canSave = !!draft?.name.trim() && !!draft.source.trim() && !isEmpty(matches)

  const handleSave = async (): Promise<void> => {
    if (!editor || !canSave || isEditorSaving) return

    const identity = editor.identity
    const submittedForm = editor.form
    setEditorState((current) => ({ ...current, error: null }))
    setPendingSaves((current) => new Set([...current, identity]))
    try {
      const { matchesText, excludesText, ...fields } = submittedForm
      const saved: BrowserUserScriptEditorDraft = {
        ...fields,
        ...(editor.id ? { id: editor.id } : {}),
        matches: splitPatternLines(matchesText),
        excludeMatches: splitPatternLines(excludesText),
      }
      const id = await controller.saveScript(saved)
      if (mounted.current)
        setEditorState((current) =>
          current.editor?.identity === identity
            ? { ...current, editor: { ...current.editor, id, baseline: submittedForm } }
            : current
        )
    } catch (error) {
      log.caught('Failed to save browser user script', error)
      if (mounted.current)
        setEditorState((current) =>
          current.editor?.identity === identity
            ? { ...current, error: AppError.getMessage(error) }
            : current
        )
    } finally {
      if (mounted.current)
        setPendingSaves((current) => {
          const next = new Set(current)
          next.delete(identity)
          return next
        })
    }
  }

  const handleCancel = (): void => {
    if (!editor || !leaveCurrentEditor()) return
    // 新建的丢掉；已有的回到打开时的样子
    setEditorState({
      editor: editor.id ? { ...editor, form: editor.baseline } : null,
      readRequest: null,
      error: null,
    })
  }

  const handleDelete = async (): Promise<void> => {
    if (!editingScript || !editor) return
    if (!confirm(t('browser.userScriptsDeleteConfirm', { name: editingScript.name }))) return
    const identity = editor.identity
    setEditorState((current) => ({ ...current, error: null }))
    try {
      await controller.deleteScript(editingScript.id)
      if (mounted.current)
        setEditorState((current) =>
          current.editor?.identity === identity
            ? { ...current, editor: null, error: null }
            : current
        )
    } catch (error) {
      log.caught('Failed to delete browser user script', error)
      if (mounted.current)
        setEditorState((current) =>
          current.editor?.identity === identity
            ? { ...current, error: AppError.getMessage(error) }
            : current
        )
    }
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
              disabled={controller.isLoading || !!controller.error}
              onCheckedChange={(enabled) =>
                void runAction(() => controller.setGlobalEnabled(enabled))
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
            {!controller.isLoading && !controller.error && isEmpty(visibleScripts) && (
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
                        void runAction(() => controller.setScriptEnabled(script.id, enabled))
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
          {!!displayedError && (
            <Text className={styles.error} role="alert">
              {displayedError}
            </Text>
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
                    {editor.id ? t('browser.userScriptsEdit') : t('browser.userScriptsCreate')}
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
                      value={draft.matchesText}
                      placeholder="https://example.com/*"
                      spellCheck={false}
                      onChange={(event) => updateDraft({ matchesText: event.target.value })}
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
                      value={draft.excludesText}
                      spellCheck={false}
                      onChange={(event) => updateDraft({ excludesText: event.target.value })}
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
                        void runAction(() => controller.runScriptNow(editingScript.id))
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
                        void runAction(() => controller.moveScript(editingScript.id, 'up'))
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
                        void runAction(() => controller.moveScript(editingScript.id, 'down'))
                      }
                    >
                      <ArrowDownIcon size={13} />
                    </IconButton>
                    <IconButton
                      size="icon-sm"
                      variant="ghost"
                      label={t('browser.userScriptsDelete', { name: editingScript.name })}
                      disabled={busy}
                      onClick={() => void handleDelete()}
                    >
                      <TrashIcon size={13} />
                    </IconButton>
                  </div>
                )}
                <div className={styles.saveActions}>
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isEditorSaving || (!!editor.id && !dirty && !isEditorLoading)}
                    onClick={handleCancel}
                  >
                    {t('common.cancel')}
                  </Button>
                  <Button
                    size="sm"
                    disabled={isEditorSaving || !canSave || (!!editor.id && !dirty)}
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
