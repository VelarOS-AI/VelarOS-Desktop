import { useCallback, useEffect, useMemo, useState } from 'react'

import type { DataTablePaginationConfig } from '@velaros/ui-foundation'

import { AgentSkillRoleIds } from '@shared/constants/skills'
import { AppError } from '@shared/error'
import type { AgentRoleId, AgentSkillConfig } from '@shared/types'
import type { SkillManagementPanelProps } from '@components/business/skill'
import { useSystemConfig } from '@hooks/app/provider/AppConfigProvider'
import { useLatest, useLockFn } from '@hooks/generic'
import { createSkillDraft, getRoleLabel } from '@hooks/settings/skill/skillSettings.shared'
import { useSkillSettingsPagination } from '@hooks/settings/skill/useSkillSettingsPagination'
import { useStableTranslate } from '@hooks/useStableMessaging'

export interface UseSkillSettingsReturn extends SkillManagementPanelProps {
  search: { query: string; setQuery: (value: string) => void }
  onCreate: () => void
}

export function useSkillSettings(): UseSkillSettingsReturn {
  const { t, tLatest } = useStableTranslate()
  const { skills: skillsConfig } = useSystemConfig()
  const { config: skills, setConfig: setSkillsConfig } = skillsConfig
  const skillsLatest = useLatest(skills)
  const setSkillsConfigLatest = useLatest(setSkillsConfig)
  const [skillSearchQuery, setSkillSearchQuery] = useState('')
  const [mode, setMode] = useState<'existing' | 'creating'>('existing')
  const [editorOpen, setEditorOpen] = useState(false)
  const [selectedId, setSelectedId] = useState<Nullable<string>>((isPresent(skills.entries[0]?.id) ? skills.entries[0]?.id : null))
  const [draft, setDraft] = useState<AgentSkillConfig>(() => createSkillDraft(skills.entries[0]))
  const [feedback, setFeedback] = useState<LooseOptional<{
    tone: 'success' | 'error'
    message: string
  }>>(null)

  const filteredEntries = useMemo(() => {
    const q = skillSearchQuery.trim().toLowerCase()
    if (!q) {
      return skills.entries
    }
    return skills.entries.filter((skill) => {
      const rolesText = skill.roleIds
        .map((roleId) => getRoleLabel(roleId, t))
        .join(' ')
        .toLowerCase()
      const haystack =
        `${skill.label} ${skill.description} ${skill.markdown} ${rolesText}`.toLowerCase()
      return haystack.includes(q)
    })
  }, [skillSearchQuery, skills.entries, t])

  const {
    page: skillListPage,
    pageSize: skillListPageSize,
    setPage: setSkillListPage,
    setPageSize: setSkillListPageSize,
  } = useSkillSettingsPagination(skillSearchQuery, filteredEntries.length)

  const selectedSkill = useMemo(
    () => (<T,>(value: T) => (isPresent(value) ? value : null))(skills.entries.find((skill) => skill.id === selectedId)),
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
    setSelectedId((isPresent(firstSkill?.id) ? firstSkill?.id : null))
    setDraft(createSkillDraft(firstSkill))
  }, [mode, selectedSkill, skills.entries])

  const updateDraft = (patch: Partial<AgentSkillConfig>): void => {
    setDraft((current) => ({
      ...current,
      ...patch,
    }))
  }

  const handleEditorOpenChange = useCallback(
    (open: boolean): void => {
      if (!open && mode === 'creating') {
        setMode('existing')
        const firstSkill = skills.entries[0]
        setSelectedId((isPresent(firstSkill?.id) ? firstSkill?.id : null))
        setDraft(createSkillDraft(firstSkill))
        setFeedback(null)
      }
      setEditorOpen(open)
    },
    [mode, skills.entries]
  )

  const handleCreate = useCallback((): void => {
    setMode('creating')
    setSelectedId(null)
    setFeedback(null)
    setDraft(createSkillDraft())
    setEditorOpen(true)
  }, [])

  const handleSelect = useCallback((skill: AgentSkillConfig): void => {
    setMode('existing')
    setSelectedId(skill.id)
    setFeedback(null)
    setDraft(createSkillDraft(skill))
    setEditorOpen(true)
  }, [])

  const handleToggleRole = (roleId: AgentRoleId, checked: boolean): void => {
    const nextRoleIds = checked
      ? [...new Set([...draft.roleIds, roleId])]
      : draft.roleIds.filter((id) => id !== roleId)

    updateDraft({ roleIds: nextRoleIds })
  }

  const validateDraft = (): Nullable<string> => {
    if (mode === 'creating') {
      if (!draft.markdown.trim()) {
        return t('settings.skillCreateFileRequired')
      }
      if (!draft.roleIds.length) {
        return t('settings.skillRoleRequired')
      }
      return null
    }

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

  const saveDraft = useLockFn(async (): Promise<void> => {
    const validationError = validateDraft()
    if (validationError) {
      setFeedback({ tone: 'error', message: validationError })
      return
    }

    const fromHeading = /^#\s+(.+)$/m.exec(draft.markdown.trim())?.[1]?.trim()
    const resolvedLabel =
      mode === 'creating'
        ? draft.label.trim() || fromHeading || tLatest.current('settings.skillDefaultName')
        : draft.label.trim()

    const nextSkill: AgentSkillConfig = {
      ...draft,
      label: resolvedLabel,
      description: mode === 'creating' ? '' : draft.description.trim(),
      markdown: draft.markdown.trim(),
      priority: Math.round(draft.priority),
      updatedAt: Date.now(),
    }
    const entriesSnapshot = skillsLatest.current.entries
    const nextEntries =
      mode === 'creating'
        ? [...entriesSnapshot, nextSkill]
        : entriesSnapshot.map((skill) => (skill.id === nextSkill.id ? nextSkill : skill))

    const result = await setSkillsConfigLatest.current({ entries: nextEntries })
    if (!result.ok) {
      setFeedback({
        tone: 'error',
        message: AppError.from(result.error, 'IPC').message,
      })
      return
    }

    setMode('existing')
    setSelectedId(nextSkill.id)
    setFeedback({ tone: 'success', message: tLatest.current('settings.skillSaved') })
  })

  const deleteDraft = useLockFn(async (): Promise<void> => {
    if (mode === 'creating') {
      setMode('existing')
      const firstSkill = skillsLatest.current.entries[0]
      setSelectedId((isPresent(firstSkill?.id) ? firstSkill?.id : null))
      setDraft(createSkillDraft(firstSkill))
      setEditorOpen(false)
      return
    }

    if (!selectedId) {
      return
    }

    const entriesSnapshot = skillsLatest.current.entries
    const nextEntries = entriesSnapshot.filter((skill) => skill.id !== selectedId)
    const result = await setSkillsConfigLatest.current({ entries: nextEntries })
    if (!result.ok) {
      setFeedback({
        tone: 'error',
        message: AppError.from(result.error, 'IPC').message,
      })
      return
    }

    const firstSkill = nextEntries[0]
    setSelectedId((isPresent(firstSkill?.id) ? firstSkill?.id : null))
    setDraft(createSkillDraft(firstSkill))
    setFeedback({ tone: 'success', message: tLatest.current('settings.skillDeleted') })
    setEditorOpen(false)
  })

  const toggleSkillEnabled = useLockFn(
    async (skill: AgentSkillConfig, enabled: boolean): Promise<void> => {
      const entriesSnapshot = skillsLatest.current.entries
      const nextEntries = entriesSnapshot.map((entry) =>
        entry.id === skill.id ? { ...entry, enabled, updatedAt: Date.now() } : entry
      )
      const result = await setSkillsConfigLatest.current({ entries: nextEntries })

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
  )

  const tablePagination = useMemo((): DataTablePaginationConfig => {
    const total = filteredEntries.length
    const pageSize = skillListPageSize
    const pageCount = Math.max(1, Math.ceil(total / pageSize))
    const safePage = Math.min(Math.max(1, skillListPage), pageCount)
    return {
      page: safePage,
      pageSize,
      onPageChange: setSkillListPage,
      onPageSizeChange: (next) => {
        setSkillListPageSize(next)
        setSkillListPage(1)
      },
      pageSizeOptions: [10, 20, 50],
      summaryText:
        total === 0
          ? t('common.paginationSummaryEmpty')
          : t('settings.skillPaginationFooterTotal', { count: total }),
      previousPageLabel: t('common.paginationPrev'),
      nextPageLabel: t('common.paginationNext'),
      pageSizeLabel: t('common.paginationPageSize'),
    }
  }, [
    filteredEntries.length,
    skillListPage,
    skillListPageSize,
    setSkillListPage,
    setSkillListPageSize,
    t,
  ])

  const emptyLabel = useMemo(() => {
    const q = skillSearchQuery.trim()
    if (q.length > 0 && skills.entries.length > 0 && filteredEntries.length === 0) {
      return t('settings.skillEmptySearch')
    }
    return t('settings.skillEmpty')
  }, [filteredEntries.length, skillSearchQuery, skills.entries.length, t])

  return {
    copy: {
      emptyLabel,
      tableColumnSkill: t('settings.skillTableColumnSkill'),
      tableColumnRoles: t('settings.skillTableColumnRoles'),
      tableColumnPriority: t('settings.skillTableColumnPriority'),
      tableColumnState: t('settings.skillTableColumnState'),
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
      createDialogDescription: t('settings.skillCreateDialogDescription'),
      editorDialogDescription: t('settings.skillEditorDialogDescription'),
      createPickFile: t('settings.skillCreatePickFile'),
      createFileHint: t('settings.skillCreateFileHint'),
      createFileFieldLabel: t('settings.skillCreateFileFieldLabel'),
      deleteLabel: t('settings.skillDelete'),
      cancelLabel: t('common.cancel'),
      saveLabel: t('common.save'),
    },
    items: filteredEntries.map((skill) => ({
      id: skill.id,
      label: skill.label,
      description: skill.description,
      meta: skill.roleIds.map((roleId) => getRoleLabel(roleId, t)).join(' · '),
      priority: skill.priority,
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
      onDelete: () => void deleteDraft(),
      onSave: () => void saveDraft(),
    },
    editorOpen,
    onEditorOpenChange: handleEditorOpenChange,
    tablePagination,
    search: {
      query: skillSearchQuery,
      setQuery: setSkillSearchQuery,
    },
    onCreate: handleCreate,
  }
}
