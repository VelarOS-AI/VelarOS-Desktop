import { DownloadSimpleIcon } from '@phosphor-icons/react'
import { isEmpty } from '@velaros-ai/core'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros-ai/ui/product/layout/Settings'
import type { ReactElement } from 'react'

import type { SystemModPackDescriptor, SystemModStatus } from '@velaros/ipc'

import { hasModSettingsGroups } from '@components/settings/registry/modSettingsModel'
import { useModSettings } from '@hooks/settings/useModSettings'
import type { MessageKey, TranslateParams } from '@/i18n'
import { useI18n } from '@/i18n'
import type { SettingsTab } from '@/pages/registry/settingsRouteContract'

type Translate = (key: MessageKey, params?: TranslateParams) => string

const ModStatusLabelKey: Record<SystemModStatus, MessageKey> = {
  active: 'settings.modsStatusActive',
  partial: 'settings.modsStatusPartial',
  rejected: 'settings.modsStatusRejected',
  inactive: 'settings.modsStatusInactive',
}

/**
 * 过了签名门的信任级闭集。
 *
 * 其余（`local-dev`，含市场那批裸 md 产物合成的 pack）一律标「未签名来源」——免签名档是刻意
 * 保留的最小破坏路径，但它**不能冒充签名级**：装了什么必须一眼看得出来。
 */
const SignedModTrustLevels: ReadonlySet<string> = new Set([
  'bundled-official',
  'marketplace-signed',
])

/** 一行 pack 的副标题：版本 + 四态 + 来源信任 + 轴账目 + 拒载原因，一次看完。 */
function describePack(pack: SystemModPackDescriptor, t: Translate): string {
  const parts = [`v${pack.version || '—'}`, t(ModStatusLabelKey[pack.status])]
  if (!SignedModTrustLevels.has(pack.trust)) parts.push(t('settings.modsUnsignedSource'))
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

interface ModsSettingsSectionProps {
  /**
   * 跳到该 mod 设置分区所在的领域区。
   *
   * mod 注册表是**高级视图**（§3.5 C6），用户视图按功能领域组织——所以这里不内嵌设置控件，
   * 只提供一个「去它待着的那个领域区」的入口。
   */
  onOpenSettingsDomain?: (domain: SettingsTab) => void
}

/**
 * Mod 注册表（设置页开发者视图）。
 *
 * 蓝图 §3.5：设置页即注册表，但不给普通用户强加 mod 心智——本页挂在 debugOnly 标签下。
 * 展示两级注册机的合并结果：本地 pack 清单 × Agent 领域轴装载四态。
 */
export function ModsSettingsSection({
  onOpenSettingsDomain,
}: ModsSettingsSectionProps = {}): ReactElement {
  const { t } = useI18n()
  const { overview, busy, message, installFromDirectory, setEnabled, uninstall, rollback } =
    useModSettings()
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
            title={t('settings.modsRegistryUnavailable', { reason: overview.degradedReason })}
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
            {!!onOpenSettingsDomain && hasModSettingsGroups(pack) && (
              <Button
                variant="link"
                onClick={() =>
                  onOpenSettingsDomain(
                    (pack.settings?.groups[0]?.domain ?? 'extensions') as SettingsTab
                  )
                }
              >
                {t('settings.modsOpenSettings')}
              </Button>
            )}
            {/* 回滚只对 managed 安装有意义（external local-dev 是开发者自己的工作目录，不回滚）。 */}
            {pack.kind === 'user' && (
              <Button variant="link" disabled={busy} onClick={() => rollback(pack.id)}>
                {t('settings.modsRollback')}
              </Button>
            )}
            {/* 随包官方 mod 只能停用；用户安装项才有两段式卸载。 */}
            {pack.kind !== 'system' && (
              <>
                <Button variant="link" disabled={busy} onClick={() => uninstall(pack.id, false)}>
                  {t('settings.modsUninstall')}
                </Button>
                <Button variant="link" disabled={busy} onClick={() => uninstall(pack.id, true)}>
                  {t('settings.modsUninstallClearData')}
                </Button>
              </>
            )}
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
