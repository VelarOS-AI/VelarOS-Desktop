import { FileCodeIcon } from '@phosphor-icons/react'
import type { ReactElement } from 'react'

import { Text } from '@velaros/ui/primitives/display/Text'

import type { UseComposerSlashSkillMenuReturn } from '@hooks/chat/composer/useComposerSlashSkillMenu'

import styles from '@/styles/components/chat/composer/ComposerSlashSkillMenu.module.css'

interface ComposerSlashSkillMenuProps {
  menu: UseComposerSlashSkillMenuReturn
  header: string
}

/** 聊天输入 / 弹出的已装技能列表（内联在 composer 顶部，随查询过滤）。 */
export function ComposerSlashSkillMenu({ menu, header }: ComposerSlashSkillMenuProps): ReactElement | null {
  if (!menu.open) return null

  return (
    <div className={styles.panel} role="listbox" aria-label={header}>
      <div className={styles.header}>{header}</div>
      <div className={styles.list}>
        {menu.items.map((skill, index) => (
          <button
            key={skill.id}
            type="button"
            role="option"
            aria-selected={index === menu.highlightedIndex}
            className={
              index === menu.highlightedIndex
                ? `${styles.item} ${styles.itemHighlighted}`
                : styles.item
            }
            onMouseEnter={() => menu.setHighlightedIndex(index)}
            onMouseDown={(event) => {
              // 防止 textarea 失焦导致选择前菜单状态变化。
              event.preventDefault()
            }}
            onClick={() => menu.selectItem(skill.id)}
          >
            <span className={styles.itemIcon}>
              <FileCodeIcon size={14} weight="fill" />
            </span>
            <span className={styles.itemMain}>
              <Text className={styles.itemLabel}>{skill.label}</Text>
              {skill.description ? (
                <Text className={styles.itemDescription}>{skill.description}</Text>
              ) : null}
            </span>
            <span className={styles.itemSlug}>/{skill.id}</span>
          </button>
        ))}
      </div>
    </div>
  )
}
