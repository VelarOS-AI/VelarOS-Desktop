import {
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react'
import {
  ArrowCounterClockwiseIcon,
  CheckCircleIcon,
  DownloadSimpleIcon,
  FileTextIcon,
  FolderIcon,
  GearSixIcon,
  GlobeHemisphereWestIcon,
  GraphIcon,
  KeyboardIcon,
  MagnifyingGlassIcon,
  PaintBrushIcon,
  PlugsConnectedIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  SparkleIcon,
  TextAaIcon,
  WarningCircleIcon,
  XIcon,
} from '@phosphor-icons/react'

import { AppError } from '@velaros/core/error'
import { Result } from '@velaros/core/result'
import type {
  AppLocale,
  WorkbenchProjectAiCodeIndexDiagnostics,
  WorkbenchProjectAiRuleFile,
  WorkbenchProjectAiRulesResult,
} from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Title } from '@velaros/ui/primitives/display/Title'
import { Input } from '@velaros/ui/primitives/forms/Input'

import { useTimerScope } from '@hooks/generic'
import type { WorkbenchKeymapConflict } from '@/features/workbench/hooks/useWorkbenchKeymapController'
import {
  markWorkbenchLanguagePluginDownloaded,
  readDownloadedWorkbenchLanguagePluginIds,
  WORKBENCH_LANGUAGE_PLUGIN_INSTALL_STATE_CHANGED_EVENT,
  WORKBENCH_LANGUAGE_PLUGIN_STORAGE_KEY,
} from '@/features/workbench/models/editor/workbenchLanguagePluginInstallState'
import {
  getDownloadableWorkbenchLanguagePlugins,
  type WorkbenchLanguagePluginDescriptor,
} from '@/features/workbench/models/editor/workbenchLanguagePluginModel'
import {
  DEFAULT_WORKBENCH_KEYBOARD_SHORTCUT_MAP,
  formatWorkbenchShortcutForPlatform,
  shortcutFromWorkbenchKeyboardEvent,
  WORKBENCH_KEYBOARD_SHORTCUT_DEFINITIONS,
  type WorkbenchKeyboardShortcutAction,
  type WorkbenchKeyboardShortcutMap,
} from '@/features/workbench/models/layout/workbenchKeyboardShortcuts'
import type {
  WorkbenchAccent,
  WorkbenchDensity,
  WorkbenchPreferences,
  WorkbenchThemeId,
} from '@/features/workbench/models/settings/workbenchPreferences'
import type { MessageKey } from '@/i18n'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import styles from '@/styles/features/workbench/WorkbenchPage.module.css'

type WorkbenchSettingsSectionId =
  | 'appearance'
  | 'editor'
  | 'ai-rules'
  | 'code-graph'
  | 'keymap'
  | 'language'
  | 'plugins'
  | 'advanced'

const WORKBENCH_NATIVE_AI_RULES_PATH = '.velar/rules.md'

interface WorkbenchSettingsDialogProps {
  conflicts: WorkbenchKeymapConflict[]
  globalGitSshKeyPath: string
  keymap: WorkbenchKeyboardShortcutMap
  locale: AppLocale
  open: boolean
  preferences: WorkbenchPreferences
  projectGitSshKeyPath: string
  project?: LooseOptional<{
    name: string
    rootPath: string
  }>
  codeIndex?: LooseOptional<WorkbenchProjectAiCodeIndexDiagnostics>
  isBuildingCodeGraph?: boolean
  onForceBuildCodeGraph?: () => void
  onCreateProjectAiRulesFile?: () => Promise<void>
  onLocaleChange: (locale: AppLocale) => void | Promise<void>
  onOpenProjectFile?: (path: string) => void | Promise<void>
  onOpenChange: (open: boolean) => void
  onPreferencesChange: (patch: Partial<WorkbenchPreferences>) => void
  onProjectGitSshKeyPathChange: (value: string) => void
  onResetAllShortcuts: () => void
  onResetPreferences: () => void
  onResetShortcut: (action: WorkbenchKeyboardShortcutAction) => void
  onSetShortcut: (action: WorkbenchKeyboardShortcutAction, shortcut: string) => void
}

const ShortcutLabelKeys: Record<WorkbenchKeyboardShortcutAction, MessageKey> = {
  'close-right-tool': 'workbench.settingsShortcutCloseRightTool',
  'quick-open': 'workbench.settingsShortcutQuickOpen',
  'run-last-command': 'workbench.settingsShortcutRunLastCommand',
  'save-all': 'workbench.settingsShortcutSaveAll',
  'save-current': 'workbench.settingsShortcutSaveCurrent',
  'toggle-actions': 'workbench.settingsShortcutToggleActions',
  'toggle-changes': 'workbench.settingsShortcutToggleChanges',
  'toggle-problems': 'workbench.settingsShortcutToggleProblems',
}

const ShortcutDescriptionKeys: Record<WorkbenchKeyboardShortcutAction, MessageKey> = {
  'close-right-tool': 'workbench.settingsShortcutCloseRightToolDescription',
  'quick-open': 'workbench.settingsShortcutQuickOpenDescription',
  'run-last-command': 'workbench.settingsShortcutRunLastCommandDescription',
  'save-all': 'workbench.settingsShortcutSaveAllDescription',
  'save-current': 'workbench.settingsShortcutSaveCurrentDescription',
  'toggle-actions': 'workbench.settingsShortcutToggleActionsDescription',
  'toggle-changes': 'workbench.settingsShortcutToggleChangesDescription',
  'toggle-problems': 'workbench.settingsShortcutToggleProblemsDescription',
}

const RemotePluginPreview = [
  {
    id: 'vue',
    label: 'Vue Language Tools',
    meta: 'Vue / Nuxt',
  },
  {
    id: 'tailwind',
    label: 'Tailwind CSS Inspector',
    meta: 'CSS / Design tokens',
  },
  {
    id: 'docker',
    label: 'Container Tools',
    meta: 'Dockerfile / Compose',
  },
]

function NativeSelect<T extends string>({
  ariaLabel,
  options,
  value,
  onChange,
}: {
  ariaLabel: string
  options: Array<{ label: string; value: T }>
  value: T
  onChange: (value: T) => void
}): ReactElement {
  return (
    <select
      className={styles.workbenchSettingsSelect}
      value={value}
      aria-label={ariaLabel}
      onChange={(event) => onChange(event.currentTarget.value as T)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  )
}

function SettingRow({
  title,
  description,
  children,
}: {
  title: string
  description?: string
  children: ReactNode
}): ReactElement {
  return (
    <div className={styles.workbenchSettingsRow}>
      <div className={styles.workbenchSettingsRowMeta}>
        <Text className={styles.workbenchSettingsRowTitle}>{title}</Text>
        {description ? (
          <Text tone="caption" className={styles.workbenchSettingsRowDescription}>
            {description}
          </Text>
        ) : null}
      </div>
      <div className={styles.workbenchSettingsRowControl}>{children}</div>
    </div>
  )
}

function WorkbenchSettingsPill({
  children,
  tone = 'default',
}: {
  children: ReactNode
  tone?: 'default' | 'success' | 'warning'
}): ReactElement {
  return (
    <span className={styles.workbenchSettingsPill} data-tone={tone}>
      {children}
    </span>
  )
}

export function WorkbenchSettingsDialog({
  conflicts,
  globalGitSshKeyPath,
  keymap,
  locale,
  open,
  preferences,
  projectGitSshKeyPath,
  project = null,
  codeIndex = null,
  isBuildingCodeGraph = false,
  onForceBuildCodeGraph,
  onCreateProjectAiRulesFile,
  onLocaleChange,
  onOpenProjectFile,
  onOpenChange,
  onPreferencesChange,
  onProjectGitSshKeyPathChange,
  onResetAllShortcuts,
  onResetPreferences,
  onResetShortcut,
  onSetShortcut,
}: WorkbenchSettingsDialogProps): Nullable<ReactElement> {
  const { t } = useI18n()
  const timers = useTimerScope('WorkbenchSettingsDialog')
  const [activeSection, setActiveSection] = useState<WorkbenchSettingsSectionId>('appearance')
  const [capturingAction, setCapturingAction] =
    useState<Nullable<WorkbenchKeyboardShortcutAction>>(null)
  const [pluginQuery, setPluginQuery] = useState('')
  const [projectAiRules, setProjectAiRules] =
    useState<Nullable<WorkbenchProjectAiRulesResult>>(null)
  const [isLoadingProjectAiRules, setIsLoadingProjectAiRules] = useState(false)
  const [projectAiRulesError, setProjectAiRulesError] = useState<Nullable<string>>(null)
  const [isCreatingProjectAiRulesFile, setIsCreatingProjectAiRulesFile] = useState(false)
  const [downloadedPluginIds, setDownloadedPluginIds] = useState<Set<string>>(() =>
    readDownloadedWorkbenchLanguagePluginIds()
  )
  const dialogRef = useRef<HTMLDivElement>(null)

  const sections = useMemo(
    () => [
      {
        id: 'appearance' as const,
        icon: <PaintBrushIcon size={17} />,
        label: t('workbench.settingsAppearance'),
        description: t('workbench.settingsAppearanceDescription'),
      },
      {
        id: 'editor' as const,
        icon: <TextAaIcon size={17} />,
        label: t('workbench.settingsEditor'),
        description: t('workbench.settingsEditorDescription'),
      },
      {
        id: 'ai-rules' as const,
        icon: <SparkleIcon size={17} />,
        label: t('workbench.settingsAiRules'),
        description: t('workbench.settingsAiRulesDescription'),
      },
      {
        id: 'code-graph' as const,
        icon: <GraphIcon size={17} />,
        label: t('workbench.settingsCodeGraph'),
        description: t('workbench.settingsCodeGraphDescription'),
      },
      {
        id: 'keymap' as const,
        icon: <KeyboardIcon size={17} />,
        label: t('workbench.settingsKeymap'),
        description: t('workbench.settingsKeymapDescription'),
      },
      {
        id: 'language' as const,
        icon: <GlobeHemisphereWestIcon size={17} />,
        label: t('workbench.settingsLanguage'),
        description: t('workbench.settingsLanguageDescription'),
      },
      {
        id: 'plugins' as const,
        icon: <PlugsConnectedIcon size={17} />,
        label: t('workbench.settingsPlugins'),
        description: t('workbench.settingsPluginsDescription'),
      },
      {
        id: 'advanced' as const,
        icon: <SlidersHorizontalIcon size={17} />,
        label: t('workbench.settingsAdvanced'),
        description: t('workbench.settingsAdvancedDescription'),
      },
    ],
    [t]
  )

  const refreshProjectAiRules = useCallback(async (): Promise<void> => {
    if (!project) {
      setProjectAiRules(null)
      setProjectAiRulesError(null)
      return
    }

    setIsLoadingProjectAiRules(true)
    setProjectAiRulesError(null)
    try {
      const result = Result.unwrap(
        await rendererIpc.workbench.getWorkbenchProjectAiRules({
          projectRoot: project.rootPath,
        })
      )
      setProjectAiRules(result)
    } catch (error) {
      setProjectAiRules(null)
      setProjectAiRulesError(AppError.from(error).message)
    } finally {
      setIsLoadingProjectAiRules(false)
    }
  }, [project?.rootPath])

  const conflictedActions = useMemo(
    () => new Set(conflicts.flatMap((conflict) => conflict.actions)),
    [conflicts]
  )

  const pluginDescriptors = useMemo(() => getDownloadableWorkbenchLanguagePlugins(), [])
  const filteredPluginDescriptors = useMemo(() => {
    const query = pluginQuery.trim().toLowerCase()
    if (!query) return pluginDescriptors

    return pluginDescriptors.filter((plugin) =>
      [plugin.id, plugin.label, plugin.packageName, ...plugin.extensions, ...plugin.languages]
        .join(' ')
        .toLowerCase()
        .includes(query)
    )
  }, [pluginDescriptors, pluginQuery])

  useEffect(() => {
    if (!open) {
      setCapturingAction(null)
      return
    }

    timers.nextFrame(() => dialogRef.current?.focus(), {
      label: 'workbench.settings.focus',
    })
  }, [open, timers])

  useEffect(() => {
    setProjectAiRules(null)
    setProjectAiRulesError(null)
  }, [project?.rootPath])

  useEffect(() => {
    if (!open || activeSection !== 'ai-rules') return

    void refreshProjectAiRules()
  }, [activeSection, open, refreshProjectAiRules])

  useEffect(() => {
    const refresh = (): void => {
      setDownloadedPluginIds(readDownloadedWorkbenchLanguagePluginIds())
    }

    const handleStorageChanged = (event: StorageEvent): void => {
      if (event.key === WORKBENCH_LANGUAGE_PLUGIN_STORAGE_KEY) {
        refresh()
      }
    }

    window.addEventListener(WORKBENCH_LANGUAGE_PLUGIN_INSTALL_STATE_CHANGED_EVENT, refresh)
    window.addEventListener('storage', handleStorageChanged)

    return () => {
      window.removeEventListener(WORKBENCH_LANGUAGE_PLUGIN_INSTALL_STATE_CHANGED_EVENT, refresh)
      window.removeEventListener('storage', handleStorageChanged)
    }
  }, [])

  if (!open) return null

  function closeDialog(): void {
    onOpenChange(false)
  }

  function handleDialogKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    event.stopPropagation()
    if (event.key === 'Escape' && !capturingAction) {
      event.preventDefault()
      closeDialog()
    }
  }

  function handleShortcutCapture(
    action: WorkbenchKeyboardShortcutAction,
    event: KeyboardEvent<HTMLButtonElement>
  ): void {
    event.preventDefault()
    event.stopPropagation()

    if (event.key === 'Escape') {
      setCapturingAction(null)
      return
    }

    const shortcut = shortcutFromWorkbenchKeyboardEvent(event.nativeEvent)
    if (!shortcut) return

    onSetShortcut(action, shortcut)
    setCapturingAction(null)
  }

  function installLanguagePlugin(plugin: WorkbenchLanguagePluginDescriptor): void {
    if (downloadedPluginIds.has(plugin.id)) return

    setDownloadedPluginIds(markWorkbenchLanguagePluginDownloaded(plugin.id))
  }

  async function createProjectAiRulesFile(): Promise<void> {
    if (!onCreateProjectAiRulesFile) return

    setIsCreatingProjectAiRulesFile(true)
    setProjectAiRulesError(null)
    try {
      await onCreateProjectAiRulesFile()
      await refreshProjectAiRules()
    } catch (error) {
      setProjectAiRulesError(AppError.from(error).message)
    } finally {
      setIsCreatingProjectAiRulesFile(false)
    }
  }

  function renderProjectAiRuleRow(file: WorkbenchProjectAiRuleFile): ReactElement {
    return (
      <div key={file.relativePath} className={styles.workbenchSettingsAiRuleRow}>
        <div className={styles.workbenchSettingsAiRuleIcon}>
          <FileTextIcon size={15} />
        </div>
        <div className={styles.workbenchSettingsAiRuleMain}>
          <div className={styles.workbenchSettingsAiRuleHeader}>
            <Text className={styles.workbenchSettingsAiRulePath}>{file.relativePath}</Text>
            <div className={styles.workbenchSettingsAiRuleBadges}>
              <WorkbenchSettingsPill>{file.sourceLabel}</WorkbenchSettingsPill>
              {file.truncated ? (
                <WorkbenchSettingsPill tone="warning">
                  {t('workbench.settingsAiRulesTruncated')}
                </WorkbenchSettingsPill>
              ) : null}
            </div>
          </div>
          <pre className={styles.workbenchSettingsAiRulePreview}>{file.content}</pre>
        </div>
        <div className={styles.workbenchSettingsAiRuleActions}>
          <Button
            size="sm"
            variant="ghost"
            disabled={!onOpenProjectFile}
            onClick={() => void onOpenProjectFile?.(file.relativePath)}
          >
            {t('workbench.settingsAiRulesOpen')}
          </Button>
        </div>
      </div>
    )
  }

  function renderAppearanceSection(): ReactElement {
    const themeOptions: Array<{ label: string; value: WorkbenchThemeId; description: string }> = [
      {
        value: 'light',
        label: t('workbench.settingsThemeLight'),
        description: t('workbench.settingsThemeLightDescription'),
      },
      {
        value: 'classic',
        label: t('workbench.settingsThemeClassic'),
        description: t('workbench.settingsThemeClassicDescription'),
      },
      {
        value: 'graphite',
        label: t('workbench.settingsThemeGraphite'),
        description: t('workbench.settingsThemeGraphiteDescription'),
      },
      {
        value: 'darcula',
        label: t('workbench.settingsThemeDarcula'),
        description: t('workbench.settingsThemeDarculaDescription'),
      },
    ]

    return (
      <div className={styles.workbenchSettingsSectionPanel}>
        <SettingRow
          title={t('workbench.settingsTheme')}
          description={t('workbench.settingsThemeDescription')}
        >
          <div className={styles.workbenchSettingsThemeGrid}>
            {themeOptions.map((option) => (
              <button
                key={option.value}
                type="button"
                className={styles.workbenchSettingsThemeButton}
                data-active={preferences.theme === option.value ? 'true' : 'false'}
                data-theme-option={option.value}
                onClick={() => onPreferencesChange({ theme: option.value })}
              >
                <span className={styles.workbenchSettingsThemeSwatch} aria-hidden="true" />
                <span className={styles.workbenchSettingsThemeCopy}>
                  <Text className={styles.workbenchSettingsThemeLabel}>{option.label}</Text>
                  <Text tone="caption" className={styles.workbenchSettingsThemeDescription}>
                    {option.description}
                  </Text>
                </span>
              </button>
            ))}
          </div>
        </SettingRow>
        <SettingRow title={t('workbench.settingsDensity')}>
          <NativeSelect<WorkbenchDensity>
            ariaLabel={t('workbench.settingsDensity')}
            value={preferences.density}
            options={[
              { value: 'compact', label: t('workbench.settingsDensityCompact') },
              { value: 'balanced', label: t('workbench.settingsDensityBalanced') },
              { value: 'comfortable', label: t('workbench.settingsDensityComfortable') },
            ]}
            onChange={(density) => onPreferencesChange({ density })}
          />
        </SettingRow>
        <SettingRow title={t('workbench.settingsAccent')}>
          <NativeSelect<WorkbenchAccent>
            ariaLabel={t('workbench.settingsAccent')}
            value={preferences.accent}
            options={[
              { value: 'blue', label: t('workbench.settingsAccentBlue') },
              { value: 'teal', label: t('workbench.settingsAccentTeal') },
              { value: 'amber', label: t('workbench.settingsAccentAmber') },
              { value: 'violet', label: t('workbench.settingsAccentViolet') },
            ]}
            onChange={(accent) => onPreferencesChange({ accent })}
          />
        </SettingRow>
      </div>
    )
  }

  function renderEditorSection(): ReactElement {
    return (
      <div className={styles.workbenchSettingsSectionPanel}>
        <SettingRow title={t('workbench.settingsEditorFontSize')}>
          <div className={styles.workbenchSettingsRangeControl}>
            <input
              type="range"
              min={11}
              max={18}
              step={0.5}
              value={preferences.editorFontSize}
              onChange={(event) =>
                onPreferencesChange({ editorFontSize: +event.currentTarget.value })
              }
            />
            <span>{preferences.editorFontSize}px</span>
          </div>
        </SettingRow>
        <SettingRow title={t('workbench.settingsEditorLineHeight')}>
          <div className={styles.workbenchSettingsRangeControl}>
            <input
              type="range"
              min={17}
              max={28}
              step={0.25}
              value={preferences.editorLineHeight}
              onChange={(event) =>
                onPreferencesChange({ editorLineHeight: +event.currentTarget.value })
              }
            />
            <span>{preferences.editorLineHeight}px</span>
          </div>
        </SettingRow>
      </div>
    )
  }

  function renderAiRulesSection(): ReactElement {
    const files = projectAiRules?.files ?? []
    const hasNativeRulesFile = files.some(
      (file) => file.relativePath === WORKBENCH_NATIVE_AI_RULES_PATH
    )

    return (
      <div className={styles.workbenchSettingsSectionPanel}>
        <div className={styles.workbenchSettingsAiRulesToolbar}>
          <div className={styles.workbenchSettingsAiRulesProject}>
            <Text className={styles.workbenchSettingsAiRulesProjectName}>
              {project?.name ?? t('workbench.settingsAiRulesNoProject')}
            </Text>
            <Text tone="caption" className={styles.workbenchSettingsAiRulesProjectPath}>
              {project?.rootPath ?? t('workbench.settingsAiRulesNoProjectDescription')}
            </Text>
          </div>
          <div className={styles.workbenchSettingsAiRulesToolbarActions}>
            <Button
              size="sm"
              variant="outline"
              className={styles.workbenchSettingsInlineButton}
              disabled={!project || isLoadingProjectAiRules}
              onClick={() => void refreshProjectAiRules()}
            >
              <ArrowCounterClockwiseIcon size={14} />
              {t('workbench.settingsAiRulesRefresh')}
            </Button>
            {!hasNativeRulesFile ? (
              <Button
                size="sm"
                variant="outline"
                className={styles.workbenchSettingsInlineButton}
                disabled={!project || isCreatingProjectAiRulesFile}
                onClick={() => void createProjectAiRulesFile()}
              >
                <PlusIcon size={14} />
                {t('workbench.settingsAiRulesCreate')}
              </Button>
            ) : null}
          </div>
        </div>

        {projectAiRulesError ? (
          <div className={styles.workbenchSettingsWarning}>
            <WarningCircleIcon size={15} />
            <Text>{projectAiRulesError}</Text>
          </div>
        ) : null}

        {projectAiRules ? (
          <div className={styles.workbenchSettingsAiRulesSummary}>
            <WorkbenchSettingsPill>
              {t('workbench.settingsAiRulesLoaded', { count: String(files.length) })}
            </WorkbenchSettingsPill>
            {projectAiRules.truncatedFiles > 0 ? (
              <WorkbenchSettingsPill tone="warning">
                {t('workbench.settingsAiRulesTruncatedCount', {
                  count: String(projectAiRules.truncatedFiles),
                })}
              </WorkbenchSettingsPill>
            ) : null}
            {projectAiRules.omittedFiles > 0 ? (
              <WorkbenchSettingsPill tone="warning">
                {t('workbench.settingsAiRulesOmittedCount', {
                  count: String(projectAiRules.omittedFiles),
                })}
              </WorkbenchSettingsPill>
            ) : null}
          </div>
        ) : null}

        {isLoadingProjectAiRules && !projectAiRules ? (
          <div className={styles.workbenchSettingsAiRulesEmpty}>
            <Text>{t('workbench.settingsAiRulesLoading')}</Text>
          </div>
        ) : files.length ? (
          <div className={styles.workbenchSettingsAiRuleList}>
            {files.map((file) => renderProjectAiRuleRow(file))}
          </div>
        ) : (
          <div className={styles.workbenchSettingsAiRulesEmpty}>
            <Text className={styles.workbenchSettingsAiRulesEmptyTitle}>
              {t('workbench.settingsAiRulesEmpty')}
            </Text>
            <Text tone="caption" className={styles.workbenchSettingsAiRulesEmptyDescription}>
              {t('workbench.settingsAiRulesEmptyDescription')}
            </Text>
          </div>
        )}
      </div>
    )
  }

  function renderCodeGraphSection(): ReactElement {
    const initialized = !!codeIndex?.initialized
    const skipped = !!codeIndex?.skipped
    const statusTone = initialized ? 'success' : skipped ? 'warning' : 'default'
    const statusLabel = initialized
      ? t('workbench.settingsCodeGraphReady')
      : skipped
        ? t('workbench.settingsCodeGraphSkipped')
        : t('workbench.settingsCodeGraphNotBuilt')

    return (
      <div className={styles.workbenchSettingsSectionPanel}>
        <SettingRow
          title={t('workbench.settingsCodeGraphStatus')}
          description={t('workbench.settingsCodeGraphStatusDescription')}
        >
          <WorkbenchSettingsPill tone={statusTone}>{statusLabel}</WorkbenchSettingsPill>
        </SettingRow>

        {codeIndex && (initialized || skipped) ? (
          <div className={styles.workbenchSettingsAiRulesSummary}>
            <WorkbenchSettingsPill>
              {t('workbench.settingsCodeGraphFiles', { count: String(codeIndex.fileCount) })}
            </WorkbenchSettingsPill>
            <WorkbenchSettingsPill>
              {t('workbench.settingsCodeGraphNodes', { count: String(codeIndex.nodeCount) })}
            </WorkbenchSettingsPill>
            <WorkbenchSettingsPill>
              {t('workbench.settingsCodeGraphEdges', { count: String(codeIndex.edgeCount) })}
            </WorkbenchSettingsPill>
            {codeIndex.watching ? (
              <WorkbenchSettingsPill tone="success">
                {t('workbench.settingsCodeGraphWatching')}
              </WorkbenchSettingsPill>
            ) : null}
          </div>
        ) : null}

        {codeIndex?.lastError ? (
          <div className={styles.workbenchSettingsWarning}>
            <WarningCircleIcon size={15} />
            <Text>{codeIndex.lastError}</Text>
          </div>
        ) : null}

        <SettingRow
          title={t('workbench.settingsCodeGraphForceBuild')}
          description={t('workbench.settingsCodeGraphForceBuildDescription')}
        >
          <Button
            size="sm"
            variant="outline"
            className={styles.workbenchSettingsInlineButton}
            disabled={!project || !onForceBuildCodeGraph || isBuildingCodeGraph}
            onClick={() => onForceBuildCodeGraph?.()}
          >
            <GraphIcon size={14} />
            {isBuildingCodeGraph
              ? t('workbench.settingsCodeGraphBuilding')
              : t('workbench.settingsCodeGraphForceBuildAction')}
          </Button>
        </SettingRow>
      </div>
    )
  }

  function renderKeymapSection(): ReactElement {
    return (
      <div className={styles.workbenchSettingsSectionPanel}>
        {conflicts.length ? (
          <div className={styles.workbenchSettingsWarning}>
            <WarningCircleIcon size={15} />
            <Text>{t('workbench.settingsShortcutConflict')}</Text>
          </div>
        ) : null}
        <div className={styles.workbenchSettingsShortcutList}>
          {WORKBENCH_KEYBOARD_SHORTCUT_DEFINITIONS.map((definition) => {
            const shortcut = keymap[definition.action]
            const isCapturing = capturingAction === definition.action
            const isDefault =
              shortcut === DEFAULT_WORKBENCH_KEYBOARD_SHORTCUT_MAP[definition.action]
            const hasConflict = conflictedActions.has(definition.action)

            return (
              <div
                key={definition.action}
                className={styles.workbenchSettingsShortcutRow}
                data-conflict={hasConflict ? 'true' : 'false'}
              >
                <div className={styles.workbenchSettingsShortcutMeta}>
                  <Text className={styles.workbenchSettingsShortcutTitle}>
                    {t(ShortcutLabelKeys[definition.action])}
                  </Text>
                  <Text tone="caption" className={styles.workbenchSettingsShortcutDescription}>
                    {t(ShortcutDescriptionKeys[definition.action])}
                  </Text>
                </div>
                <div className={styles.workbenchSettingsShortcutControls}>
                  <button
                    type="button"
                    className={styles.workbenchSettingsShortcutCapture}
                    data-capturing={isCapturing ? 'true' : 'false'}
                    onClick={() => setCapturingAction(definition.action)}
                    onKeyDown={(event) => handleShortcutCapture(definition.action, event)}
                  >
                    {isCapturing
                      ? t('workbench.settingsShortcutRecording')
                      : formatWorkbenchShortcutForPlatform(shortcut)}
                  </button>
                  <IconButton
                    variant="ghost"
                    size="icon-sm"
                    className={styles.workbenchSettingsSmallIconButton}
                    disabled={isDefault}
                    label={t('workbench.settingsShortcutReset')}
                    title={t('workbench.settingsShortcutReset')}
                    onClick={() => onResetShortcut(definition.action)}
                  >
                    <ArrowCounterClockwiseIcon size={14} />
                  </IconButton>
                </div>
              </div>
            )
          })}
        </div>
      </div>
    )
  }

  function renderLanguageSection(): ReactElement {
    return (
      <div className={styles.workbenchSettingsSectionPanel}>
        <SettingRow
          title={t('workbench.settingsWorkbenchLanguage')}
          description={t('workbench.settingsWorkbenchLanguageDescription')}
        >
          <NativeSelect<AppLocale>
            ariaLabel={t('workbench.settingsWorkbenchLanguage')}
            value={locale}
            options={[
              { value: 'zh-CN', label: t('common.chinese') },
              { value: 'en-US', label: t('common.english') },
            ]}
            onChange={(nextLocale) => void onLocaleChange(nextLocale)}
          />
        </SettingRow>
      </div>
    )
  }

  function renderPluginsSection(): ReactElement {
    return (
      <div className={styles.workbenchSettingsSectionPanel}>
        <div className={styles.workbenchSettingsPluginSearch}>
          <MagnifyingGlassIcon size={14} />
          <Input
            size="sm"
            value={pluginQuery}
            placeholder={t('workbench.settingsPluginsSearchPlaceholder')}
            onChange={(event) => setPluginQuery(event.currentTarget.value)}
          />
        </div>
        <div className={styles.workbenchSettingsPluginList}>
          {filteredPluginDescriptors.map((plugin) => {
            const installed = downloadedPluginIds.has(plugin.id)
            return (
              <div key={plugin.id} className={styles.workbenchSettingsPluginRow}>
                <div className={styles.workbenchSettingsPluginIcon}>
                  <PlugsConnectedIcon size={15} />
                </div>
                <div className={styles.workbenchSettingsPluginMeta}>
                  <Text className={styles.workbenchSettingsPluginName}>{plugin.label}</Text>
                  <Text tone="caption" className={styles.workbenchSettingsPluginDescription}>
                    {plugin.extensions.join(', ')} · {plugin.packageName}
                  </Text>
                </div>
                <div className={styles.workbenchSettingsPluginActions}>
                  {installed ? (
                    <WorkbenchSettingsPill tone="success">
                      <CheckCircleIcon size={13} />
                      {t('workbench.settingsPluginInstalled')}
                    </WorkbenchSettingsPill>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      className={styles.workbenchSettingsInlineButton}
                      onClick={() => installLanguagePlugin(plugin)}
                    >
                      <DownloadSimpleIcon size={13} />
                      {t('workbench.settingsPluginInstall')}
                    </Button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
        <div className={styles.workbenchSettingsRemotePlugins}>
          <div className={styles.workbenchSettingsSubHeader}>
            <Text className={styles.workbenchSettingsSubTitle}>
              {t('workbench.settingsRemotePlugins')}
            </Text>
            <WorkbenchSettingsPill>
              {t('workbench.settingsRemotePluginsFuture')}
            </WorkbenchSettingsPill>
          </div>
          {RemotePluginPreview.map((plugin) => (
            <div key={plugin.id} className={styles.workbenchSettingsPluginRow}>
              <div className={styles.workbenchSettingsPluginIcon}>
                <PlugsConnectedIcon size={15} />
              </div>
              <div className={styles.workbenchSettingsPluginMeta}>
                <Text className={styles.workbenchSettingsPluginName}>{plugin.label}</Text>
                <Text tone="caption" className={styles.workbenchSettingsPluginDescription}>
                  {plugin.meta}
                </Text>
              </div>
              <Button size="sm" variant="ghost" disabled>
                {t('workbench.settingsPluginBrowse')}
              </Button>
            </div>
          ))}
        </div>
      </div>
    )
  }

  function renderAdvancedSection(): ReactElement {
    return (
      <div className={styles.workbenchSettingsSectionPanel}>
        <SettingRow
          title={t('workbench.settingsGitSshKeyPath')}
          description={t('workbench.settingsGitSshKeyPathDescription')}
        >
          <Input
            size="sm"
            value={projectGitSshKeyPath}
            placeholder={
              globalGitSshKeyPath
                ? t('workbench.settingsGitSshKeyPathGlobalPlaceholder', {
                    path: globalGitSshKeyPath,
                  })
                : t('workbench.settingsGitSshKeyPathPlaceholder')
            }
            onChange={(event) => onProjectGitSshKeyPathChange(event.currentTarget.value)}
          />
        </SettingRow>
        <SettingRow title={t('workbench.settingsResetAppearance')}>
          <Button
            size="sm"
            variant="outline"
            className={styles.workbenchSettingsInlineButton}
            onClick={onResetPreferences}
          >
            <ArrowCounterClockwiseIcon size={14} />
            {t('workbench.settingsReset')}
          </Button>
        </SettingRow>
        <SettingRow title={t('workbench.settingsResetKeymap')}>
          <Button
            size="sm"
            variant="outline"
            className={styles.workbenchSettingsInlineButton}
            onClick={onResetAllShortcuts}
          >
            <ArrowCounterClockwiseIcon size={14} />
            {t('workbench.settingsReset')}
          </Button>
        </SettingRow>
      </div>
    )
  }

  function renderActiveSection(): ReactElement {
    switch (activeSection) {
      case 'appearance': {
        return renderAppearanceSection()
      }
      case 'editor': {
        return renderEditorSection()
      }
      case 'ai-rules': {
        return renderAiRulesSection()
      }
      case 'code-graph': {
        return renderCodeGraphSection()
      }
      case 'keymap': {
        return renderKeymapSection()
      }
      case 'language': {
        return renderLanguageSection()
      }
      case 'plugins': {
        return renderPluginsSection()
      }
      default: {
        return renderAdvancedSection()
      }
    }
  }

  const activeSectionMeta = sections.find((section) => section.id === activeSection) ?? sections[0]

  return (
    <div
      className={styles.workbenchSettingsOverlay}
      role="presentation"
      onKeyDown={handleDialogKeyDown}
    >
      <div
        ref={dialogRef}
        className={styles.workbenchSettingsDialog}
        role="dialog"
        aria-modal="true"
        aria-labelledby="workbench-settings-title"
        tabIndex={-1}
      >
        <header className={styles.workbenchSettingsHeader}>
          <div className={styles.workbenchSettingsTitleGroup}>
            <span className={styles.workbenchSettingsTitleIcon}>
              <GearSixIcon size={17} />
            </span>
            <div>
              <Title
                level={4}
                className={styles.workbenchSettingsTitle}
                id="workbench-settings-title"
              >
                {t('workbench.settingsTitle')}
              </Title>
              <Text tone="caption" className={styles.workbenchSettingsSubtitle}>
                {activeSectionMeta.label}
              </Text>
            </div>
          </div>
          <IconButton
            variant="ghost"
            size="icon-sm"
            className={styles.workbenchSettingsCloseButton}
            label={t('common.cancel')}
            title={t('common.cancel')}
            onClick={closeDialog}
          >
            <XIcon size={16} />
          </IconButton>
        </header>
        <div className={styles.workbenchSettingsBody}>
          <nav
            className={styles.workbenchSettingsSidebar}
            aria-label={t('workbench.settingsTitle')}
          >
            <div className={styles.workbenchSettingsProjectContext}>
              <span className={styles.workbenchSettingsProjectContextIcon}>
                <FolderIcon size={15} />
              </span>
              <div className={styles.workbenchSettingsProjectContextCopy}>
                <Text className={styles.workbenchSettingsProjectContextLabel}>
                  {t('workbench.settingsProjectContext')}
                </Text>
                <Text className={styles.workbenchSettingsProjectContextName}>
                  {project?.name ?? t('workbench.settingsProjectContextNoProject')}
                </Text>
                <Text tone="caption" className={styles.workbenchSettingsProjectContextPath}>
                  {project?.rootPath ?? t('workbench.settingsProjectContextNoProjectDescription')}
                </Text>
              </div>
            </div>
            {sections.map((section) => (
              <button
                key={section.id}
                type="button"
                className={styles.workbenchSettingsNavItem}
                data-active={activeSection === section.id ? 'true' : 'false'}
                onClick={() => setActiveSection(section.id)}
              >
                {section.icon}
                <span className={styles.workbenchSettingsNavCopy}>
                  <span className={styles.workbenchSettingsNavLabel}>{section.label}</span>
                  <span className={styles.workbenchSettingsNavDescription}>
                    {section.description}
                  </span>
                </span>
              </button>
            ))}
          </nav>
          <section className={styles.workbenchSettingsContent}>
            <div className={styles.workbenchSettingsContentHeader}>
              <span className={styles.workbenchSettingsContentHeaderIcon}>
                {activeSectionMeta.icon}
              </span>
              <div className={styles.workbenchSettingsContentHeaderCopy}>
                <Text className={styles.workbenchSettingsContentTitle}>
                  {activeSectionMeta.label}
                </Text>
                <Text tone="caption" className={styles.workbenchSettingsContentDescription}>
                  {activeSectionMeta.description}
                </Text>
              </div>
            </div>
            {renderActiveSection()}
          </section>
        </div>
      </div>
    </div>
  )
}
