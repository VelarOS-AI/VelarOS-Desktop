import { type ReactElement, useState } from 'react'
import { MagnifyingGlassIcon, PlusIcon, TrashIcon } from '@phosphor-icons/react'

import { Button, Inline, Stack, Switch, Text } from '@velaros/ui-foundation'
import { CopyButton, DeleteOutlineIconButton } from '@velaros/ui-velar'

import {
  GhostIconSmPreview,
  TwoButtonDialogFooterPreview,
} from '@/features/componentLibrary/examples/FoundationExamplePresenters'
import {
  ButtonIconPlayground,
  buttonIconPlaygroundCode,
} from '@/features/componentLibrary/playgrounds'
import { useI18n } from '@/i18n'

function TopBarClearActionPreview(): ReactElement {
  const { t } = useI18n()

  return (
    <Button variant="secondary" size="sm">
      <TrashIcon size={14} />
      {t('componentLibrary.exampleButtonClearChat')}
    </Button>
  )
}

function SaveDialogFooterPreview(): ReactElement {
  const { t } = useI18n()
  return <TwoButtonDialogFooterPreview primaryLabel={t('common.save')} />
}

function DeleteDialogFooterPreview(): ReactElement {
  const { t } = useI18n()
  return (
    <TwoButtonDialogFooterPreview primaryLabel={t('common.delete')} primaryVariant="destructive" />
  )
}

function SearchSectionIconPreview(): ReactElement {
  const { t } = useI18n()
  return (
    <GhostIconSmPreview label={t('componentLibrary.exampleButtonSearchSection')}>
      <MagnifyingGlassIcon size={18} />
    </GhostIconSmPreview>
  )
}

function CreateSkillIconPreview(): ReactElement {
  const { t } = useI18n()
  return (
    <GhostIconSmPreview label={t('componentLibrary.exampleButtonCreateSkill')}>
      <PlusIcon size={18} />
    </GhostIconSmPreview>
  )
}

export function ButtonAuxiliaryExamples(): ReactElement {
  const [deleteBordered, setDeleteBordered] = useState(false)
  const { t } = useI18n()

  return (
    <Stack gap="sm">
      <Inline gap="sm" align="center" wrap="wrap">
        <CopyButton
          value="bun run scripts:run typecheck:web"
          label={t('componentLibrary.buttonAuxiliaryExample.copyLabel')}
          copiedLabel={t('componentLibrary.buttonAuxiliaryExample.copiedLabel')}
          variant="outline"
        />
        <DeleteOutlineIconButton
          label={t('componentLibrary.buttonAuxiliaryExample.deleteLabel')}
          bordered={deleteBordered}
          onClick={() => undefined}
        />
        <Switch
          size="sm"
          tone="neutral"
          checked={deleteBordered}
          onCheckedChange={setDeleteBordered}
          aria-label={t('componentLibrary.buttonAuxiliaryExample.deleteBorderedAria')}
        />
        <Text tone="caption">{t('componentLibrary.buttonAuxiliaryExample.borderedToggleHint')}</Text>
      </Inline>
    </Stack>
  )
}

const buttonRecommendations = [
  {
    id: 'primary-command',
    title: 'Settings dialog footer (save flow)',
    description:
      'Same pairing as MemoryEditDialog: outline cancel plus primary save, both size="sm", inside SettingsPanelDialog footer.',
    preview: <SaveDialogFooterPreview />,
    code: `// components/settings/memory/MemoryEditDialog.tsx
<Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
  {t('common.cancel')}
</Button>
<Button size="sm" disabled={submitting} onClick={onSave}>
  {action}
</Button>`,
  },
  {
    id: 'secondary-command',
    title: 'Destructive confirmation footer',
    description:
      'Same as MemoryDeleteDialog: outline dismiss plus destructive confirm with compact sm controls.',
    preview: <DeleteDialogFooterPreview />,
    code: `// components/settings/memory/MemoryDeleteDialog.tsx
<Button variant="outline" size="sm" onClick={() => onOpenChange(false)}>
  {t('common.cancel')}
</Button>
<Button variant="destructive" size="sm" onClick={onConfirm}>
  {t('memory.deleteConfirmAction')}
</Button>`,
  },
  {
    id: 'destructive-command',
    title: 'Top bar secondary action',
    description:
      'Same as TopBar clear affordance: secondary variant, sm size, leading Phosphor icon with short verb.',
    preview: <TopBarClearActionPreview />,
    code: `// components/shell/TopBar.tsx
<Button variant="secondary" size="sm" onClick={() => setClearDialogOpen(true)}>
  <TrashIcon size={14} />
  {t('topBar.clear')}
</Button>`,
  },
]

const iconButtonRecommendations = [
  {
    id: 'toolbar-icon',
    title: 'Anchored search control (memory settings)',
    description:
      'Same wiring as MemorySettingsPanel section search: ghost + icon-sm inside AnchoredPopover anchor slot.',
    preview: <SearchSectionIconPreview />,
    code: `// components/settings/memory/MemorySettingsPanel.tsx
<IconButton
  {...anchorProps}
  label={t('memory.sectionSearchAriaLabel')}
  variant="ghost"
  size="icon-sm"
  className={styles.searchIconBtn}
>
  <MagnifyingGlassIcon size={18} />
</IconButton>`,
  },
  {
    id: 'visible-boundary',
    title: 'Section title addon (skills)',
    description:
      'Same as SkillSettingsPanel title row: ghost icon-sm for create next to the section search popover.',
    preview: <CreateSkillIconPreview />,
    code: `// components/settings/sections/SkillSettingsPanel.tsx
<IconButton
  label={t('settings.skillCreate')}
  variant="ghost"
  size="icon-sm"
  className={styles.searchIconBtn}
  onClick={onCreate}
>
  <PlusIcon size={18} />
</IconButton>`,
  },
]

export const buttonAndIconRecommendations = [...buttonRecommendations, ...iconButtonRecommendations]

export { ButtonIconPlayground, buttonIconPlaygroundCode }
