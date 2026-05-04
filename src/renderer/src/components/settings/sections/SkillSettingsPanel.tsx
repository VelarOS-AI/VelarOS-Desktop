import { useEffect, useMemo, useState, type ReactElement } from 'react'
import { PlusIcon, Trash2Icon } from 'lucide-react'
import { AgentSkillRoleIds, DefaultAgentSkillPriority } from '@shared/constants/skills'
import type { AgentRoleId, AgentSkillConfig } from '@shared/types'
import { AppError } from '@shared/error'
import { useSystemConfig } from '@/hooks/app/AppConfigProvider'
import {
  Badge,
  Button,
  Checkbox,
  Input,
  NumberInput,
  SettingsCard,
  Stack,
  Switch,
  Textarea,
} from '@/components/ui'
import { useI18n } from '@/i18n'
import styles from '@/styles/SettingsPage.module.css'

function createSkillId(): string {
  return `global:${globalThis.crypto?.randomUUID?.() ?? Date.now().toString(36)}`
}

function createSkillDraft(skill?: AgentSkillConfig): AgentSkillConfig {
  if (skill) {
    return structuredClone(skill)
  }

  return {
    id: createSkillId(),
    label: '',
    description: '',
    enabled: true,
    roleIds: ['single-model-agent'],
    priority: DefaultAgentSkillPriority,
    markdown: '',
    updatedAt: Date.now(),
  }
}

function getRoleLabel(roleId: AgentRoleId, t: ReturnType<typeof useI18n>['t']): string {
  switch (roleId) {
    case 'chat':
      return t('settings.skillRoleChat')
    case 'operator':
      return t('settings.skillRoleOperator')
    case 'architect':
      return t('settings.skillRoleArchitect')
    case 'browser':
      return t('settings.skillRoleBrowser')
    case 'coder':
      return t('settings.skillRoleCoder')
    default:
      return t('settings.skillRoleSingle')
  }
}

export function SkillSettingsPanel(): ReactElement {
  const { t } = useI18n()
  const { skills, setSkillsConfig } = useSystemConfig()
  const [mode, setMode] = useState<'existing' | 'creating'>('existing')
  const [selectedId, setSelectedId] = useState<string | null>(skills.entries[0]?.id ?? null)
  const [draft, setDraft] = useState<AgentSkillConfig>(() => createSkillDraft(skills.entries[0]))
  const [feedback, setFeedback] = useState<{
    tone: 'success' | 'error'
    message: string
  } | null>(null)

  const selectedSkill = useMemo(
    () => skills.entries.find((skill) => skill.id === selectedId) ?? null,
    [selectedId, skills.entries]
  )

  useEffect(() => {
    if (mode === 'creating') {
      return
    }

    if (selectedSkill) {
      setDraft(createSkillDraft(selectedSkill))
      return
    }

    const firstSkill = skills.entries[0]
    setSelectedId(firstSkill?.id ?? null)
    setDraft(createSkillDraft(firstSkill))
  }, [mode, selectedSkill, skills.entries])

  const updateDraft = (patch: Partial<AgentSkillConfig>): void => {
    setDraft((current) => ({
      ...current,
      ...patch,
    }))
  }

  const handleCreate = (): void => {
    setMode('creating')
    setSelectedId(null)
    setFeedback(null)
    setDraft(createSkillDraft())
  }

  const handleSelect = (skill: AgentSkillConfig): void => {
    setMode('existing')
    setSelectedId(skill.id)
    setFeedback(null)
    setDraft(createSkillDraft(skill))
  }

  const handleToggleRole = (roleId: AgentRoleId, checked: boolean): void => {
    const nextRoleIds = checked
      ? [...new Set([...draft.roleIds, roleId])]
      : draft.roleIds.filter((id) => id !== roleId)

    updateDraft({ roleIds: nextRoleIds })
  }

  const validateDraft = (): string | null => {
    if (draft.label.trim().isBlank) {
      return t('settings.skillNameRequired')
    }

    if (!draft.roleIds.length) {
      return t('settings.skillRoleRequired')
    }

    if (draft.markdown.trim().isBlank) {
      return t('settings.skillMarkdownRequired')
    }

    return null
  }

  const saveDraft = async (): Promise<void> => {
    const validationError = validateDraft()
    if (validationError) {
      setFeedback({ tone: 'error', message: validationError })
      return
    }

    const nextSkill: AgentSkillConfig = {
      ...draft,
      label: draft.label.trim(),
      description: draft.description.trim(),
      markdown: draft.markdown.trim(),
      priority: Math.round(draft.priority),
      updatedAt: Date.now(),
    }
    const nextEntries =
      mode === 'creating'
        ? [...skills.entries, nextSkill]
        : skills.entries.map((skill) => (skill.id === nextSkill.id ? nextSkill : skill))

    const result = await setSkillsConfig({ entries: nextEntries })
    if (!result.ok) {
      setFeedback({
        tone: 'error',
        message: AppError.from(result.error, 'IPC').message,
      })
      return
    }

    setMode('existing')
    setSelectedId(nextSkill.id)
    setFeedback({ tone: 'success', message: t('settings.skillSaved') })
  }

  const deleteDraft = async (): Promise<void> => {
    if (mode === 'creating') {
      setMode('existing')
      const firstSkill = skills.entries[0]
      setSelectedId(firstSkill?.id ?? null)
      setDraft(createSkillDraft(firstSkill))
      return
    }

    if (!selectedId) {
      return
    }

    const nextEntries = skills.entries.filter((skill) => skill.id !== selectedId)
    const result = await setSkillsConfig({ entries: nextEntries })
    if (!result.ok) {
      setFeedback({
        tone: 'error',
        message: AppError.from(result.error, 'IPC').message,
      })
      return
    }

    const firstSkill = nextEntries[0]
    setSelectedId(firstSkill?.id ?? null)
    setDraft(createSkillDraft(firstSkill))
    setFeedback({ tone: 'success', message: t('settings.skillDeleted') })
  }

  const toggleSkillEnabled = async (skill: AgentSkillConfig, enabled: boolean): Promise<void> => {
    const nextEntries = skills.entries.map((entry) =>
      entry.id === skill.id ? { ...entry, enabled, updatedAt: Date.now() } : entry
    )
    const result = await setSkillsConfig({ entries: nextEntries })

    if (!result.ok) {
      setFeedback({
        tone: 'error',
        message: AppError.from(result.error, 'IPC').message,
      })
      return
    }

    if (draft.id === skill.id) {
      updateDraft({ enabled })
    }
  }

  return (
    <Stack gap="md">
      <div className={styles.skillToolbar}>
        <Button size="sm" onClick={handleCreate}>
          <PlusIcon size={16} />
          {t('settings.skillCreate')}
        </Button>
      </div>

      <div className={styles.skillGrid}>
        <SettingsCard className={styles.skillListCard}>
          <div className={styles.skillCardHeader}>
            <p className={styles.skillCardTitle}>{t('settings.skillListTitle')}</p>
            <span className={styles.skillCardMeta}>
              {t('settings.skillCount', { count: skills.entries.length })}
            </span>
          </div>

          {skills.entries.length ? (
            <div className={styles.skillList}>
              {skills.entries.map((skill) => (
                <div
                  key={skill.id}
                  className={[
                    styles.skillListItem,
                    mode === 'existing' && selectedId === skill.id
                      ? styles.skillListItemActive
                      : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                >
                  <button
                    type="button"
                    className={styles.skillListSelect}
                    onClick={() => handleSelect(skill)}
                  >
                    <div className={styles.skillListItemCopy}>
                      <div className={styles.skillListItemHeader}>
                        <p className={styles.skillListItemTitle}>{skill.label}</p>
                        <Badge variant={skill.enabled ? 'default' : 'outline'}>
                          {skill.enabled ? t('settings.skillEnabled') : t('settings.skillDisabled')}
                        </Badge>
                      </div>
                      <p className={styles.skillListItemMeta}>
                        {skill.roleIds.map((roleId) => getRoleLabel(roleId, t)).join(' · ')}
                      </p>
                    </div>
                  </button>
                  <Switch
                    checked={skill.enabled}
                    size="sm"
                    onCheckedChange={(checked) => {
                      void toggleSkillEnabled(skill, checked)
                    }}
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className={styles.skillEmpty}>{t('settings.skillEmpty')}</div>
          )}
        </SettingsCard>

        <SettingsCard className={styles.skillEditorCard}>
          <div className={styles.skillEditorHeader}>
            <div className={styles.skillEditorTitleWrap}>
              <p className={styles.skillCardTitle}>
                {mode === 'creating' ? t('settings.skillNewTitle') : t('settings.skillEditorTitle')}
              </p>
              <Badge variant={draft.enabled ? 'default' : 'outline'}>
                {draft.enabled ? t('settings.skillEnabled') : t('settings.skillDisabled')}
              </Badge>
            </div>
            <Switch
              checked={draft.enabled}
              size="sm"
              onCheckedChange={(checked) => updateDraft({ enabled: checked })}
            />
          </div>

          <div className={styles.skillForm}>
            <label className={styles.skillField}>
              <span className={styles.skillFieldLabel}>{t('settings.skillNameLabel')}</span>
              <Input
                size="sm"
                value={draft.label}
                placeholder={t('settings.skillNamePlaceholder')}
                onChange={(event) => updateDraft({ label: event.target.value })}
              />
            </label>

            <label className={styles.skillField}>
              <span className={styles.skillFieldLabel}>{t('settings.skillDescriptionLabel')}</span>
              <Input
                size="sm"
                value={draft.description}
                placeholder={t('settings.skillDescriptionPlaceholder')}
                onChange={(event) => updateDraft({ description: event.target.value })}
              />
            </label>

            <label className={styles.skillField}>
              <span className={styles.skillFieldLabel}>{t('settings.skillPriorityLabel')}</span>
              <NumberInput
                size="sm"
                min={0}
                max={999}
                value={draft.priority}
                onChange={(priority) => updateDraft({ priority })}
              />
            </label>

            <div className={styles.skillField}>
              <span className={styles.skillFieldLabel}>{t('settings.skillRolesLabel')}</span>
              <div className={styles.skillRoleGrid}>
                {AgentSkillRoleIds.map((roleId) => (
                  <div key={roleId} className={styles.skillRoleOption}>
                    <Checkbox
                      checked={draft.roleIds.includes(roleId)}
                      size="sm"
                      onCheckedChange={(checked) => handleToggleRole(roleId, checked)}
                    />
                    <span>{getRoleLabel(roleId, t)}</span>
                  </div>
                ))}
              </div>
            </div>

            <label className={styles.skillField}>
              <span className={styles.skillFieldLabel}>{t('settings.skillMarkdownLabel')}</span>
              <Textarea
                className={styles.skillMarkdownTextarea}
                size="sm"
                value={draft.markdown}
                placeholder={t('settings.skillMarkdownPlaceholder')}
                onChange={(event) => updateDraft({ markdown: event.target.value })}
              />
            </label>
          </div>

          <div className={styles.skillActions}>
            <Button variant="outline" size="sm" onClick={deleteDraft}>
              <Trash2Icon size={15} />
              {mode === 'creating' ? t('common.cancel') : t('settings.skillDelete')}
            </Button>
            <Button size="sm" onClick={() => void saveDraft()}>
              {t('common.save')}
            </Button>
          </div>

          {feedback && (
            <p
              className={[
                styles.feedback,
                feedback.tone === 'success' ? styles.feedbackSaved : styles.feedbackError,
              ]
                .filter(Boolean)
                .join(' ')}
            >
              {feedback.message}
            </p>
          )}
        </SettingsCard>
      </div>
    </Stack>
  )
}
