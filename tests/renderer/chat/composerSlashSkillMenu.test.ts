import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { describe, expect, test } from 'bun:test'

import {
  filterSlashSkillOptions,
  isSlashSkillSelected,
  NoSlashSkillHighlightIndex,
  resolveNextSlashSkillHighlightIndex,
  resolveSlashSkillSelectionIndex,
  resolveSlashSkillToggleSelected,
} from '../../../src/renderer/src/hooks/chat/composer/useComposerSlashSkillMenu'
import { enUSMessages } from '../../../src/renderer/src/i18n/messages/en-US'
import { zhCNMessages } from '../../../src/renderer/src/i18n/messages/zh-CN'

const SlashSkillMenuCssPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/components/chat/composer/ComposerSlashSkillMenu.module.css'
)
const ChatInputCssPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/styles/components/chat/composer/ChatInput.module.css'
)
const ChatInputPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/components/chat/composer/ChatInput.tsx'
)
const AddMenuSubmenuSectionsPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/components/chat/composer/addMenu/ComposerAddMenuSubmenuSections.tsx'
)
const SlashSkillMenuComponentPath = resolve(
  import.meta.dir,
  '../../../src/renderer/src/components/chat/composer/ComposerSlashSkillMenu.tsx'
)

describe('composer slash skill menu', () => {
  test('filters skills by typed id, title, or description text', () => {
    const skills = [
      {
        id: 'project-bug-debugging',
        label: '项目 Bug 复现调试',
        description: '当用户报告项目中的 bug、异常、测试失败时使用。',
      },
      {
        id: 'project-workspace-changes',
        label: '项目修改',
        description: '当用户要求在项目工作区修改代码、修复问题、实现功能时使用。',
      },
      {
        id: 'external-report',
        label: '周报整理',
        description: '整理报告。',
      },
    ]

    expect(filterSlashSkillOptions(skills, '修改').map((skill) => skill.id)).toEqual([
      'project-workspace-changes',
    ])
    expect(filterSlashSkillOptions(skills, 'bug').map((skill) => skill.id)).toEqual([
      'project-bug-debugging',
    ])
    expect(filterSlashSkillOptions(skills, '实现功能').map((skill) => skill.id)).toEqual([
      'project-workspace-changes',
    ])
  })

  test('filters skills by the displayed slash slug with flexible separators', () => {
    const skills = [
      {
        id: 'project-bug-debugging',
        label: '项目 Bug 复现调试',
        description: '定位项目问题。',
      },
      {
        id: 'project-workspace-changes',
        label: '项目修改',
        description: '修改代码。',
      },
    ]

    expect(filterSlashSkillOptions(skills, '/debugg').map((skill) => skill.id)).toEqual([
      'project-bug-debugging',
    ])
    expect(filterSlashSkillOptions(skills, ' debugg').map((skill) => skill.id)).toEqual([
      'project-bug-debugging',
    ])
    expect(filterSlashSkillOptions(skills, 'project workspace').map((skill) => skill.id)).toEqual([
      'project-workspace-changes',
    ])
  })

  test('keeps the displayed slug in the title row instead of shortening the description row', () => {
    const component = readFileSync(SlashSkillMenuComponentPath, 'utf8')
    const css = readFileSync(SlashSkillMenuCssPath, 'utf8')
    const titleRowBlock = css.match(/\.itemTitleRow\s*\{[^}]+\}/u)?.[0] ?? ''
    const titlePrimaryBlock = css.match(/\.itemTitlePrimary\s*\{[^}]+\}/u)?.[0] ?? ''
    const slugBlock = css.match(/\.itemSlug\s*\{[^}]+\}/u)?.[0] ?? ''

    expect(component.indexOf('className={styles.itemTitleRow}')).toBeLessThan(
      component.indexOf('className={styles.itemDescription}')
    )
    expect(component.indexOf('className={styles.itemSlug}')).toBeLessThan(
      component.indexOf('className={styles.itemDescription}')
    )
    expect(titleRowBlock).toContain('width: 100%;')
    expect(titlePrimaryBlock).toContain('flex: 1 1 auto;')
    expect(slugBlock).toContain('margin-left: auto;')
  })

  test('uses fixed cyan for highlighted card background', () => {
    const source = readFileSync(SlashSkillMenuCssPath, 'utf8')

    expect(source).toContain('--composer-slash-skill-accent: #0f766e;')
    expect(source).toContain('--composer-slash-skill-bg: rgba(15, 118, 110, 0.055);')
    expect(source).toContain('.item:hover,\n.itemHighlighted {')
    expect(source).toContain('background: var(--composer-slash-skill-bg);')
  })

  test('keeps skill titles on the normal foreground color when highlighted or selected', () => {
    const source = readFileSync(SlashSkillMenuCssPath, 'utf8')

    expect(source).not.toContain('.itemHighlighted .itemLabel')
    expect(source).not.toContain('.itemSelected .itemLabel')
    expect(source).toContain('color: var(--foreground);')
  })

  test('toggles selected skills without replacing the existing selection set', () => {
    const selectedSkillIds = ['project-bug-debugging', 'external-report']

    expect(isSlashSkillSelected('project-bug-debugging', selectedSkillIds)).toBe(true)
    expect(resolveSlashSkillToggleSelected('project-bug-debugging', selectedSkillIds)).toBe(false)
    expect(resolveSlashSkillToggleSelected('project-workspace-changes', selectedSkillIds)).toBe(
      true
    )
  })

  test('uses lighter fixed cyan for selected card background', () => {
    const source = readFileSync(SlashSkillMenuCssPath, 'utf8')
    const listBlock = source.match(/\.list\s*\{[^}]+\}/u)?.[0] ?? ''
    const selectedBlock = source.match(/\.itemSelected\s*\{[^}]+\}/u)?.[0] ?? ''

    expect(listBlock).toContain('gap: 3px;')
    expect(source).toContain('--composer-slash-skill-bg-strong: rgba(15, 118, 110, 0.08);')
    expect(selectedBlock).toContain('background: var(--composer-slash-skill-bg-strong);')
  })

  test('keeps add-menu selected skills free of selected row background', () => {
    const source = readFileSync(ChatInputCssPath, 'utf8')
    const listBlock = source.match(/\.composerSkillList\s*\{[^}]+\}/u)?.[0] ?? ''
    const itemBlock = source.match(/\.composerSkillItem\s*\{[^}]+\}/u)?.[0] ?? ''
    const selectedBlock =
      source.match(/\.composerSkillItem\[data-selected='true'\]\s*\{[^}]+\}/u)?.[0] ?? ''
    const titleRowBlock = source.match(/\.composerSkillTitleRow\s*\{[^}]+\}/u)?.[0] ?? ''

    expect(listBlock).toContain('gap: 3px;')
    expect(itemBlock).toContain('--composer-skill-fg: #0f766e;')
    expect(itemBlock).toContain('--composer-skill-bg: rgba(15, 118, 110, 0.075);')
    expect(selectedBlock).toContain('border-color: transparent;')
    expect(selectedBlock).toContain('background: transparent;')
    expect(selectedBlock).not.toContain('background: var(--composer-skill-bg);')
    expect(selectedBlock).not.toContain('color: var(--composer-skill-fg);')
    expect(titleRowBlock).toContain('display: inline-flex;')
    expect(titleRowBlock).toContain('width: auto;')
  })

  test('keeps the add-menu selected check fixed on the right edge', () => {
    const css = readFileSync(ChatInputCssPath, 'utf8')
    const component = readFileSync(AddMenuSubmenuSectionsPath, 'utf8')
    const checkBlock = css.match(/\.composerSkillCheck\s*\{[^}]+\}/u)?.[0] ?? ''

    expect(component).toContain('className={styles.composerSkillItem}')
    expect(component).toContain('selectedIndicator=')
    expect(checkBlock).toContain('margin-left: auto;')
  })

  test('recomputes selected skill state for open menus after chip removal', () => {
    const source = readFileSync(ChatInputPath, 'utf8')

    expect(source).toContain('const selectedSkillIdSet = new Set(selectedSkillIds)')
    expect(source).not.toContain('useMemo(() => new Set(selectedSkillIds), [selectedSkillIds])')
  })

  test('labels built-in selectable skills as official in chat menus', () => {
    expect(zhCNMessages.chat.composerSkillBuiltInBadge).toBe('官方')
    expect(enUSMessages.chat.composerSkillBuiltInBadge).toBe('Official')
  })

  test('uses css hover instead of pointer state for slash skill hover', () => {
    const component = readFileSync(SlashSkillMenuComponentPath, 'utf8')
    const css = readFileSync(SlashSkillMenuCssPath, 'utf8')

    expect(NoSlashSkillHighlightIndex).toBe(-1)
    expect(resolveNextSlashSkillHighlightIndex(NoSlashSkillHighlightIndex, 3, 'down')).toBe(0)
    expect(resolveNextSlashSkillHighlightIndex(NoSlashSkillHighlightIndex, 3, 'up')).toBe(2)
    expect(resolveSlashSkillSelectionIndex(NoSlashSkillHighlightIndex, 3)).toBe(0)
    expect(resolveSlashSkillSelectionIndex(1, 3)).toBe(1)
    expect(component).not.toContain('onMouseEnter')
    expect(component).not.toContain('onMouseLeave')
    expect(css).toContain('.item:hover,\n.itemHighlighted {')
    expect(css).toContain('.item:hover .itemIcon,')
  })
})
