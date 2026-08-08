import { type ReactElement, useMemo } from 'react'
import { ArrowClockwiseIcon, DownloadSimpleIcon } from '@phosphor-icons/react'
import { isEmpty } from '@velaros-ai/core'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsCard, SettingsRow, SettingsStatus } from '@velaros-ai/ui/product/layout/Settings'

import type { ModSettingValue, SystemModPackDescriptor } from '@velaros/ipc'

import { ModSettingsGroupSection } from '@components/settings/registry/ModSettingsGroupSection'
import { useModSettings } from '@hooks/settings/useModSettings'
import { useModSettingValues } from '@hooks/settings/useModSettingValues'
import { ModStatusLabelKey, ModStatusTone } from '@utils/settings/modPackPresentation'
import type { MessageKey, TranslateParams } from '@/i18n'
import { useI18n } from '@/i18n'

import styles from './ModsPage.module.css'

type Translate = (key: MessageKey, params?: TranslateParams) => string

/**
 * Mods 管理页 —— 注册表**不再住设置页**，且**只列社区与用户自装的扩展**。
 *
 * 设置页回答「这个功能怎么调」，本页回答「我装了什么、开着没」。
 *
 * 页面刻意只有一层：**一个 mod 一张卡**，卡上只有身份、状态、开关、它自己的设置，
 * 以及已授权的 Ring 0 权限。逐轴贡献计数与装载诊断都已删除——那是给 mod 作者和排障用的
 * 内部账目，不是用户要在这一页读的东西（要看走 headless 与调试面板）。
 *
 * **随包官方件里只藏「基础设施」那一档**（`visibility: 'internal'`，不是折叠、也不是调试档可见，
 * 是不渲染）。出厂默认关的官方可选能力（game / remote-host）**照列在本页**：它们走的就是
 * mod 装载链，按机制归类就该住这里——docs/mod-registry-settings-organization.md §12 的分界是
 * 「会不会执行代码」，不是「官方还是社区」。详见下方 `userPacks` 处的判决注释。
 */

/**
 * 过了签名门的信任级闭集。
 *
 * 其余（`local-dev`，含市场那批裸 md 产物合成的 pack）一律标「未签名来源」——免签名档是刻意
 * 保留的最小破坏路径，但它不能冒充签名级：装了什么必须一眼看得出来。
 */
const SignedModTrustLevels: ReadonlySet<string> = new Set([
  'bundled-official',
  'marketplace-signed',
])

interface ModCardProps {
  pack: SystemModPackDescriptor
  busy: boolean
  t: Translate
  /** 该 mod 的落盘设置分片（`mods.<modId>.*`）。 */
  settingValues: Readonly<Record<string, unknown>>
  onSetEnabled: (id: string, enabled: boolean) => void
  /** 只卸载、不清数据（`clearData` 恒 false，见控件槽注释）。 */
  onUninstall: (id: string) => void
  onRevokePermission: (modId: string, permission: string) => void
  onSettingChange: (modId: string, key: string, value: ModSettingValue) => void
}

function ModCard({
  pack,
  busy,
  t,
  settingValues,
  onSetEnabled,
  onUninstall,
  onRevokePermission,
  onSettingChange,
}: ModCardProps): ReactElement {
  // 停用态的 pack trust 为空串——官方随包件（kind==='system'）停用时不能因此被打成「未签名来源」。
  const unsigned = pack.kind !== 'system' && !SignedModTrustLevels.has(pack.trust)
  const settingsGroups = pack.settings?.groups ?? []

  return (
    <>
      <SettingsCard>
        <SettingsRow
          title={pack.displayName || pack.id}
          description={pack.description || undefined}
          action={
            <span className={styles.pills}>
              <SettingsStatus>{`v${pack.version || '—'}`}</SettingsStatus>
              <SettingsStatus tone={ModStatusTone[pack.status]}>
                {t(ModStatusLabelKey[pack.status])}
              </SettingsStatus>
              {!!unsigned && (
                <SettingsStatus tone="warning">{t('modsPage.unsignedSource')}</SettingsStatus>
              )}
            </span>
          }
        >
          {/*
            卸载在开关左边，开关恒在最右（与全站复合行一致）。
            **只有一个卸载**，且**永不清数据**：`clearData: false` 走 §3.7 的
            orphaned-but-preserved——盘上产物留着，下次装回来接着用。
            「卸载并清除数据」这条不可逆的路已从界面移除。
          */}
          {/* 随包官方项只能停用，不能卸载。 */}
          {pack.kind !== 'system' && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => onUninstall(pack.id)}>
              {t('modsPage.uninstall')}
            </Button>
          )}
          <Switch
            size="sm"
            checked={pack.enabled}
            disabled={busy}
            aria-label={pack.displayName || pack.id}
            onCheckedChange={(enabled) => onSetEnabled(pack.id, enabled)}
          />
        </SettingsRow>

        {/*
          授权是**安全事实**：停用 / 拒载的 mod 也照列——用户必须能看见「这个我停掉的 mod
          手上还攥着 fs:write」并当场撤销。
        */}
        {pack.grantedPermissions.map((permission) => (
          <SettingsRow
            key={`${pack.id}:${permission}`}
            title={permission}
            description={t('modsPage.permissionHint', { id: pack.id })}
            action={<SettingsStatus tone="info">{t('modsPage.permissionsTitle')}</SettingsStatus>}
          >
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onRevokePermission(pack.id, permission)}
            >
              {t('modsPage.permissionRevoke')}
            </Button>
          </SettingsRow>
        ))}

      </SettingsCard>

      {/*
        mod 的设置分区**默认就住这里**——「一个 mod 的注册集中到一起」。作者显式声明了
        `domain` 或 `ownTab` 的分区会**额外**在设置页再出现一份（见 modSettingsContributions），
        两处渲染的是同一个组件、吃同一份数据，不是两套机制。
      */}
      {settingsGroups.map((group) => (
        <ModSettingsGroupSection
          key={`${pack.id}:${group.id}`}
          modId={pack.id}
          modName={pack.displayName || pack.id}
          group={group}
          values={settingValues}
          onChange={onSettingChange}
          t={t}
        />
      ))}
    </>
  )
}

export default function ModsPage(): ReactElement {
  const { t } = useI18n()
  const {
    overview,
    busy,
    message,
    refresh,
    installFromDirectory,
    setEnabled,
    uninstall,
    revokePermission,
  } = useModSettings()
  const settingValues = useModSettingValues()

  /**
   * internal（随包且出厂默认启用的基础设施）不渲染；**官方可选能力包照列**。
   *
   * game / remote-host 曾短暂迁去「官方插件」页，用户裁决搬回：它们走的就是 mod 装载链
   * （贡献轴 / partial 激活 / 注册表），按机制归类应住这里——§12 的分界是「会不会执行代码」，
   * 不是「官方还是社区」。本页因此 = 社区/用户 pack + 官方可选 mod，仍无基础设施噪音。
   */
  const userPacks = useMemo(() => {
    const all = [...(overview?.packs ?? []), ...(overview?.bundled ?? [])]
    return all.filter((pack) => pack.visibility !== 'internal')
  }, [overview])

  const issueCount = userPacks.filter(
    (pack) => pack.status === 'rejected' || pack.status === 'partial'
  ).length

  return (
    <div className={styles.root}>
      <div className={styles.content}>
        <header className={styles.header}>
          <div>
            <h1>{t('modsPage.title')}</h1>
            <p>{t('modsPage.description')}</p>
          </div>
          <div className={styles.pills}>
            <IconButton
              label={t('modsPage.refresh')}
              variant="ghost"
              size="icon-sm"
              disabled={busy}
              onClick={refresh}
            >
              <ArrowClockwiseIcon size={17} />
            </IconButton>
            <IconButton
              label={t('modsPage.install')}
              variant="ghost"
              size="icon-sm"
              disabled={busy}
              onClick={installFromDirectory}
            >
              <DownloadSimpleIcon size={17} />
            </IconButton>
          </div>
        </header>

        <div className={styles.summaryCounts}>
          <SettingsStatus>
            {t('modsPage.summaryInstalled', { count: String(userPacks.length) })}
          </SettingsStatus>
          <SettingsStatus tone="success">
            {t('modsPage.summaryEnabled', {
              count: String(userPacks.filter((pack) => pack.enabled).length),
            })}
          </SettingsStatus>
          {issueCount > 0 && (
            <SettingsStatus tone="warning">
              {t('modsPage.summaryIssues', { count: String(issueCount) })}
            </SettingsStatus>
          )}
        </div>

        {overview === null && <p className={styles.stateText}>{t('modsPage.loading')}</p>}
        {!!overview?.degradedReason && (
          <p className={styles.stateText}>
            {t('modsPage.registryUnavailable', { reason: overview.degradedReason })}
          </p>
        )}
        {!!message && <p className={styles.stateText}>{message}</p>}

        {overview !== null && isEmpty(userPacks) && (
          <p className={styles.stateText}>{t('modsPage.empty')}</p>
        )}

        <div className={styles.modList}>
          {userPacks.map((pack) => (
            <ModCard
              key={pack.id}
              pack={pack}
              busy={busy}
              t={t}
              settingValues={settingValues.values[pack.id] ?? {}}
              onSetEnabled={setEnabled}
              onUninstall={(id) => uninstall(id, false)}
              onRevokePermission={revokePermission}
              onSettingChange={settingValues.setValue}
            />
          ))}
        </div>
      </div>
    </div>
  )
}
