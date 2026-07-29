import { DownloadSimpleIcon } from '@phosphor-icons/react'
import { isEmpty } from '@velaros-ai/core'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'

import type { SystemModPackDescriptor, SystemModStatus } from '@velaros/ipc'

import { useModSettings } from '@hooks/settings/useModSettings'
import type { MessageKey, TranslateParams } from '@/i18n'
import { useI18n } from '@/i18n'

type Translate = (key: MessageKey, params?: TranslateParams) => string

const ModStatusLabelKey: Record<SystemModStatus, MessageKey> = {
  active: 'settings.modsStatusActive',
  partial: 'settings.modsStatusPartial',
  rejected: 'settings.modsStatusRejected',
  inactive: 'settings.modsStatusInactive',
}

/** 一行 pack 的副标题：版本 + 四态 + 轴账目 + 拒载原因，一次看完。 */
function describePack(pack: SystemModPackDescriptor, t: Translate): string {
  const parts = [`v${pack.version || '—'}`, t(ModStatusLabelKey[pack.status])]
  if (!isEmpty(pack.activeAxes)) {
    parts.push(t('settings.modsAxesActive', { axes: pack.activeAxes.join(', ') }))
  }
  if (!isEmpty(pack.absentAxes)) {
    parts.push(t('settings.modsAxesAbsent', { axes: pack.absentAxes.join(', ') }))
  }
  if (!isEmpty(pack.unroutedAxes)) {
    parts.push(t('settings.modsAxesUnrouted', { axes: pack.unroutedAxes.join(', ') }))
  }
  if (pack.contributionCount > 0) {
    parts.push(t('settings.modsContributionCount', { count: pack.contributionCount }))
  }
  if (!pack.agentAxis) parts.push(t('settings.modsNonAgentPack'))
  parts.push(...pack.reasons)
  return parts.join(' · ')
}

/**
 * Mod 注册表（设置页开发者视图）。
 *
 * 蓝图 §3.5：设置页即注册表，但不给普通用户强加 mod 心智——本页挂在 debugOnly 标签下。
 * 展示两级注册机的合并结果：Kernel pack 清单 × Agent 领域轴装载四态。
 */
export function ModsSettingsSection(): ReactElement {
  const { t } = useI18n()
  const { overview, busy, message, installFromDirectory, setEnabled } = useModSettings()
  const packs = overview?.packs ?? []
  const bundled = overview?.bundled ?? []
  const isEmptyRegistry = overview !== null && isEmpty(packs) && isEmpty(bundled)

  return (
    <SettingsSection
      title={t('settings.modsTitle')}
      description={t('settings.modsDescription')}
      titleAddon={
        <IconButton
          label={t('settings.modsInstallAction')}
          variant="ghost"
          size="icon-sm"
          disabled={busy}
          onClick={installFromDirectory}
        >
          <DownloadSimpleIcon size={17} />
        </IconButton>
      }
    >
      <SettingsCard>
        {overview === null && <SettingsRow title={t('settings.modsLoading')} />}
        {!!overview?.degradedReason && (
          <SettingsRow
            title={t('settings.modsKernelUnavailable', { reason: overview.degradedReason })}
          />
        )}
        {bundled.map((pack) => (
          <SettingsRow
            key={pack.id}
            title={`${pack.id} · ${t('settings.modsBundledTitle')}`}
            description={describePack(pack, t)}
          />
        ))}
        {packs.map((pack) => (
          <SettingsRow
            key={pack.id}
            title={`${pack.id} (${pack.kind})`}
            description={describePack(pack, t)}
          >
            <Switch
              checked={pack.enabled}
              disabled={busy}
              onCheckedChange={(enabled) => setEnabled(pack.id, enabled)}
            />
          </SettingsRow>
        ))}
        {isEmptyRegistry && <SettingsRow title={t('settings.modsEmpty')} />}
        {!!message && <SettingsRow title={message} />}
      </SettingsCard>
    </SettingsSection>
  )
}
