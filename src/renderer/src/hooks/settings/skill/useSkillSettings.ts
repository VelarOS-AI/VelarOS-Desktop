import { useEffect, useMemo, useState } from 'react'
import { AgentSkillRoleIds, DefaultAgentSkillPriority } from '@shared/constants/skills'
import { AppError } from '@shared/error'
import type { AgentRoleId, AgentSkillConfig } from '@shared/types'
import type { SkillManagementPanelProps } from '@/components/business/skill'
import { useSystemConfig } from '@/hooks/app/provider/AppConfigProvider'
import { useI18n } from '@/i18n'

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
    roleIds: ['solo-agent'],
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

type UseSkillSettingsReturn = SkillManagementPanelProps

export function useSkillSettings(): UseSkillSettingsReturn {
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

  return {
    copy: {
      createLabel: t('settings.skillCreate'),
      listTitle: t('settings.skillListTitle'),
      listMeta: t('settings.skillCount', { count: skills.entries.length }),
      emptyLabel: t('settings.skillEmpty'),
      editorTitle: t('settings.skillEditorTitle'),
      newTitle: t('settings.skillNewTitle'),
      enabledLabel: t('settings.skillEnabled'),
      disabledLabel: t('settings.skillDisabled'),
      nameLabel: t('settings.skillNameLabel'),
      namePlaceholder: t('settings.skillNamePlaceholder'),
      descriptionLabel: t('settings.skillDescriptionLabel'),
      descriptionPlaceholder: t('settings.skillDescriptionPlaceholder'),
      priorityLabel: t('settings.skillPriorityLabel'),
      rolesLabel: t('settings.skillRolesLabel'),
      markdownLabel: t('settings.skillMarkdownLabel'),
      markdownPlaceholder: t('settings.skillMarkdownPlaceholder'),
      deleteLabel: t('settings.skillDelete'),
      cancelLabel: t('common.cancel'),
      saveLabel: t('common.save'),
    },
    items: skills.entries.map((skill) => ({
      id: skill.id,
      label: skill.label,
      meta: skill.roleIds.map((roleId) => getRoleLabel(roleId, t)).join(' · '),
      enabled: skill.enabled,
      selected: mode === 'existing' && selectedId === skill.id,
      onSelect: () => handleSelect(skill),
      onEnabledChange: (checked) => {
        void toggleSkillEnabled(skill, checked)
      },
    })),
    editor: {
      mode,
      enabled: draft.enabled,
      label: draft.label,
      description: draft.description,
      priority: draft.priority,
      markdown: draft.markdown,
      roleOptions: AgentSkillRoleIds.map((roleId) => ({
        id: roleId,
        label: getRoleLabel(roleId, t),
        checked: draft.roleIds.includes(roleId),
        onChange: (checked) => handleToggleRole(roleId, checked),
      })),
      feedback,
      onEnabledChange: (checked) => updateDraft({ enabled: checked }),
      onLabelChange: (label) => updateDraft({ label }),
      onDescriptionChange: (description) => updateDraft({ description }),
      onPriorityChange: (priority) => updateDraft({ priority }),
      onMarkdownChange: (markdown) => updateDraft({ markdown }),
      onDelete: deleteDraft,
      onSave: () => void saveDraft(),
    },
    onCreate: handleCreate,
  }
}
