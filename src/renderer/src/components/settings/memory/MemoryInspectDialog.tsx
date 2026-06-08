import { IconButton } from '@velaros/ui/primitives/buttons/IconButton'
import { Badge } from '@velaros/ui/primitives/display/Badge'
import { SettingsPanelDialog } from '@velaros/ui/primitives/overlays/SettingsPanelDialog'
import { cloneElement, isValidElement, type ReactElement, useMemo } from 'react'
import { StyleUtils } from '@utils/style/style.utils'

import {
  MemoryRecordDetail,
  type MemoryRecordDetailAction,
  type MemoryRecordDetailBadge,
  type MemoryRecordDetailProps,
  type MemoryRecordDetailValue,
} from '@components/business/memory'

import { useIsDarkMode } from '@/hooks/style/useIsDarkMode'
import { resolveMemoryPillTintedForegroundStyle } from '@/utils/style/tintedSurfacePresets'

import inspectStyles from '@/styles/components/settings/memory/MemoryInspectDialog.module.css'

const cx = StyleUtils.bindCx(inspectStyles)

function actionIconForFooter(icon: MemoryRecordDetailAction['icon']): LooseOptional<ReactElement> {
  if (!icon) return null
  if (isValidElement(icon)) return cloneElement(icon, { size: 18 } as { size?: number })
  return null
}

function iconButtonVariant(
  action: MemoryRecordDetailAction
): 'ghost' | 'destructiveGhost' | 'destructiveOutline' {
  if (action.variant === 'destructiveOutline') return 'destructiveOutline'
  if (
    action.variant === 'destructive' ||
    action.variant === 'destructiveGhost' ||
    action.id === 'delete'
  ) return 'destructiveGhost'
  return 'ghost'
}

function actionAriaLabel(action: MemoryRecordDetailAction): string {
  if (isString(action.label)) return action.label
  return action.id
}

function headerStatusBadgeToneClass(tone: MemoryRecordDetailBadge['pillTone']): string {
  switch (tone) {
    case 'index-partial':
      return inspectStyles.headerStatusIndexPartial
    case 'index-failed':
      return inspectStyles.headerStatusIndexFailed
    case 'archived':
      return inspectStyles.headerStatusArchived
    case 'index-pending':
    default:
      return inspectStyles.headerStatusIndexPending
  }
}

function MemoryInspectHeaderStatusBadge({
  badge,
}: {
  badge: MemoryRecordDetailBadge
}): ReactElement {
  const isDarkMode = useIsDarkMode()
  const pillTone = badge.pillTone ?? 'index-pending'
  const foregroundStyle = useMemo(
    () => resolveMemoryPillTintedForegroundStyle(pillTone, isDarkMode),
    [isDarkMode, pillTone]
  )

  return (
    <Badge
      variant="secondary"
      className={StyleUtils.cn(
        cx('headerStatusBadge'),
        headerStatusBadgeToneClass(badge.pillTone)
      )}
      style={foregroundStyle}
    >
      {badge.label}
    </Badge>
  )
}

interface MemoryInspectDialogProps {
  open: boolean
  detail: MemoryRecordDetailProps
  onOpenChange: (open: boolean) => void
}

export function MemoryInspectDialog({
  open,
  detail,
  onOpenChange,
}: MemoryInspectDialogProps): ReactElement {
  const value = detail.value
  const indexStatusBadges = value?.badges?.filter((b) => b.id === 'index-status') ?? []
  const displayValue: Nullable<MemoryRecordDetailValue> = value
    ? {
        ...value,
        actions: undefined,
        badges: value.badges?.filter((b) => b.id !== 'index-status') ?? [],
      }
    : null

  return (
    <SettingsPanelDialog
      open={open && !!value}
      onOpenChange={onOpenChange}
      title={value?.title ?? ''}
      chroming="soft"
      titleAddon={
        optionalWhen((indexStatusBadges.length > 0), ((
          <>
            {indexStatusBadges.map((b) => (
              <MemoryInspectHeaderStatusBadge key={b.id} badge={b} />
            ))}
          </>
        )))
      }
      size="viewport60"
      bodyClassName={cx("dialogBody")}
      footer={
        toNullable(value?.actions?.map((action) => (
          <IconButton
            key={action.id}
            size="icon-sm"
            variant={iconButtonVariant(action)}
            label={actionAriaLabel(action)}
            disabled={action.disabled}
            onClick={() => {
              action.onClick()
            }}
          >
            {actionIconForFooter(action.icon)}
          </IconButton>
        )))
      }
    >
      <MemoryRecordDetail
        value={displayValue}
        emptyLabel={detail.emptyLabel}
        surface="plain"
        hideActions
        hideTitle
        embeddedInDialog
      />
    </SettingsPanelDialog>
  )
}
