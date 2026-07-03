import { useCallback, useEffect, useMemo, useState } from 'react'
import type React from 'react'

import type { ChatInputSkillOption } from '@components/chat/composer/chatInputTypes'

/** 输入值是否处于斜杠调用形态：以 / 开头的单行短查询。 */
export function isSlashSkillQuery(value: string): boolean {
  return value.startsWith('/') && !value.includes('\n') && value.length <= 64
}

/** 按 / 后的查询词过滤技能（id/名称/描述，不区分大小写）。 */
export function filterSlashSkillOptions(
  skills: readonly ChatInputSkillOption[],
  query: string
): ChatInputSkillOption[] {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return [...skills]

  return skills.filter((skill) =>
    [skill.id, skill.label, skill.description ?? '']
      .join('\n')
      .toLowerCase()
      .includes(normalized)
  )
}

interface UseComposerSlashSkillMenuInput {
  value: string
  disabled: boolean
  availableSkills: readonly ChatInputSkillOption[]
  updateSelectedSkill: (skillId: string, enabled: boolean) => void
  clearInput: () => void
}

export interface UseComposerSlashSkillMenuReturn {
  open: boolean
  items: ChatInputSkillOption[]
  highlightedIndex: number
  setHighlightedIndex: (index: number) => void
  selectItem: (skillId: string) => void
  /** 返回 true 表示按键已被斜杠菜单消费，调用方不要再走发送等默认行为。 */
  handleKeyDown: (event: React.KeyboardEvent<HTMLTextAreaElement>) => boolean
}

/**
 * 聊天输入 `/` 斜杠技能菜单（Claude Code 同款交互）：
 * 输入以 `/` 开头即弹出已装技能列表，随查询过滤；↑↓ 移动、Enter/点击选中、Esc 关闭。
 * 选中 = 技能进入 selectedSkillIds（chips 条显示），同时清掉输入框里的 /query。
 */
export function useComposerSlashSkillMenu({
  value,
  disabled,
  availableSkills,
  updateSelectedSkill,
  clearInput,
}: UseComposerSlashSkillMenuInput): UseComposerSlashSkillMenuReturn {
  const [dismissed, setDismissed] = useState(false)
  const [highlightedIndex, setHighlightedIndex] = useState(0)

  const query = isSlashSkillQuery(value) ? value.slice(1) : null
  const items = useMemo(
    () => (query === null ? [] : filterSlashSkillOptions(availableSkills, query)),
    [availableSkills, query]
  )
  const open = !disabled && !dismissed && query !== null && !items.isEmpty

  // 输入变化时复位：重新打开、重置高亮到第一项。
  useEffect(() => {
    setDismissed(false)
    setHighlightedIndex(0)
  }, [value])

  const selectItem = useCallback(
    (skillId: string): void => {
      updateSelectedSkill(skillId, true)
      clearInput()
    },
    [clearInput, updateSelectedSkill]
  )

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLTextAreaElement>): boolean => {
      if (!open) return false

      switch (event.key) {
        case 'ArrowDown':
          event.preventDefault()
          setHighlightedIndex((index) => (index + 1) % items.length)
          return true
        case 'ArrowUp':
          event.preventDefault()
          setHighlightedIndex((index) => (index - 1 + items.length) % items.length)
          return true
        case 'Enter': {
          if (event.nativeEvent.isComposing) return false
          event.preventDefault()
          const item = items[Math.min(highlightedIndex, items.length - 1)]
          if (item) selectItem(item.id)
          return true
        }
        case 'Escape':
          event.preventDefault()
          setDismissed(true)
          return true
        default:
          return false
      }
    },
    [highlightedIndex, items, open, selectItem]
  )

  return { open, items, highlightedIndex, setHighlightedIndex, selectItem, handleKeyDown }
}
