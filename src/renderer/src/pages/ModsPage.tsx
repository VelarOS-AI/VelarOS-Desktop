import { type DragEvent, type ReactElement, useEffect, useState } from 'react'
import { ArrowClockwiseIcon, DownloadSimpleIcon } from '@phosphor-icons/react'
import { isEmpty } from '@velaros-ai/core'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Checkbox } from '@velaros-ai/ui/primitives/forms/Checkbox'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@velaros-ai/ui/primitives/overlays/Dialog'
import { SettingsCard, SettingsRow, SettingsStatus } from '@velaros-ai/ui/product/layout/Settings'

import type {
  ModSettingValue,
  SystemModArchiveScanReport,
  SystemModPackDescriptor,
  SystemModPermissionRisk,
  SystemOfficialModMarketEntry,
} from '@velaros/ipc'

import { ModSettingsGroupSection } from '@components/settings/registry/ModSettingsGroupSection'
import { useModSettings } from '@hooks/settings/useModSettings'
import { useModSettingValues } from '@hooks/settings/useModSettingValues'
import type { MessageKey, TranslateParams } from '@/i18n'
import { useI18n } from '@/i18n'
import { resolveDroppedFilePath } from '@/ipc'

import { resolveModPresentation } from './officialModPresentation'

import styles from './ModsPage.module.css'

type Translate = (key: MessageKey, params?: TranslateParams) => string

const PermissionRiskTone: Record<SystemModPermissionRisk, 'info' | 'warning' | 'danger'> = {
  standard: 'info',
  sensitive: 'warning',
  high: 'danger',
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function ModImportDialog({
  scan,
  busy,
  t,
  onCancel,
  onInstall,
}: {
  scan: Nullable<SystemModArchiveScanReport>
  busy: boolean
  t: Translate
  onCancel: () => void
  onInstall: (permissions: readonly string[], trustConfirmed: boolean) => void
}): ReactElement {
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [trusted, setTrusted] = useState(false)

  useEffect(() => {
    setSelected(new Set())
    setTrusted(false)
  }, [scan?.scanId])

  const selectAll = (): void => {
    setSelected(new Set(scan?.permissions.map((permission) => permission.id) ?? []))
  }
  const canInstall = !!scan?.installable && (scan.trust.kind !== 'user-imported' || trusted)

  return (
    <Dialog open={!!scan} onOpenChange={(open) => !open && !busy && onCancel()}>
      <DialogContent className={styles.importDialog} showClose={!busy}>
        <DialogHeader>
          <DialogTitle>
            {t('modsPage.importTitle', { name: scan?.mod.displayName ?? '' })}
          </DialogTitle>
          <DialogDescription>
            {t('modsPage.importDescription', {
              id: scan?.mod.id ?? '',
              version: scan?.mod.version ?? '',
            })}
          </DialogDescription>
        </DialogHeader>

        {!!scan && (
          <div className={styles.importBody}>
            <div className={styles.importMeta}>
              <SettingsStatus
                tone={scan.trust.kind === 'marketplace-signed' ? 'success' : 'warning'}
              >
                {scan.trust.label}
              </SettingsStatus>
              <span>{scan.fileName}</span>
              <span>{formatBytes(scan.archiveBytes)}</span>
              <span>{t('modsPage.importFiles', { count: scan.fileCount })}</span>
            </div>

            {scan.findings.length > 0 && (
              <div className={styles.findingList}>
                {scan.findings.map((finding) => (
                  <p
                    key={`${finding.code}:${finding.message}`}
                    className={
                      finding.severity === 'blocking' ? styles.blockingFinding : styles.finding
                    }
                  >
                    {finding.message}
                  </p>
                ))}
              </div>
            )}

            <div className={styles.permissionHeader}>
              <div>
                <h3>{t('modsPage.importPermissions')}</h3>
                <p>{t('modsPage.importPermissionsHint')}</p>
              </div>
              <div className={styles.pills}>
                <Button
                  variant="ghost"
                  size="sm"
                  disabled={busy}
                  onClick={() => setSelected(new Set())}
                >
                  {t('modsPage.approveNone')}
                </Button>
                <Button variant="outline" size="sm" disabled={busy} onClick={selectAll}>
                  {t('modsPage.approveAll')}
                </Button>
              </div>
            </div>

            {scan.permissions.length === 0 ? (
              <p className={styles.permissionEmpty}>{t('modsPage.noPermissionsRequested')}</p>
            ) : (
              <div className={styles.permissionList}>
                {scan.permissions.map((permission) => (
                  <label key={permission.id} className={styles.permissionRow}>
                    <Checkbox
                      checked={selected.has(permission.id)}
                      disabled={busy}
                      size="sm"
                      onCheckedChange={(checked) => {
                        setSelected((current) => {
                          const next = new Set(current)
                          if (checked) next.add(permission.id)
                          else next.delete(permission.id)
                          return next
                        })
                      }}
                    />
                    <span className={styles.permissionCopy}>
                      <span className={styles.permissionTitle}>
                        {permission.label}
                        <SettingsStatus tone={PermissionRiskTone[permission.risk]}>
                          {t(`modsPage.permissionRisk.${permission.risk}`)}
                        </SettingsStatus>
                      </span>
                      <span>{permission.description}</span>
                      <code>{permission.id}</code>
                    </span>
                  </label>
                ))}
              </div>
            )}

            {scan.trust.kind === 'user-imported' && (
              <label className={styles.trustRow}>
                <Checkbox
                  checked={trusted}
                  disabled={busy}
                  size="sm"
                  onCheckedChange={setTrusted}
                />
                <span>{t('modsPage.trustExternalSource')}</span>
              </label>
            )}
          </div>
        )}

        <DialogFooter>
          <Button variant="outline" size="sm" disabled={busy} onClick={onCancel}>
            {t('common.cancel')}
          </Button>
          <Button
            size="sm"
            disabled={busy || !canInstall}
            onClick={() => onInstall([...selected], trusted)}
          >
            {t('modsPage.installSelected', { count: selected.size })}
          </Button>
          {!!scan?.permissions.length && (
            <Button
              size="sm"
              disabled={busy || !canInstall}
              onClick={() =>
                onInstall(
                  scan.permissions.map((permission) => permission.id),
                  trusted
                )
              }
            >
              {t('modsPage.approveAllAndInstall')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Mods 管理页 —— 注册表**不再住设置页**，列出完整的官方、社区与用户 Mod 清单。
 *
 * 设置页回答「这个功能怎么调」，本页回答「我装了什么、开着没」。
 *
 * 页面刻意只有一层：**一个 mod 一张卡**，卡上只有身份、版本、来源、开关、它自己的设置，
 * 以及已授权的 Ring 0 权限。逐轴贡献计数与装载诊断都已删除——那是给 mod 作者和排障用的
 * 内部账目，不是用户要在这一页读的东西（要看走 headless 与调试面板）。
 *
 * 随包的日常核心 Mod 与从市场安装的官方 Mod 共用一套启停、权限和卸载生命周期；
 * `internal` 只留给插件宿主适配器，不在 Mods 页重复露面。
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

function MarketModCard({
  entry,
  busy,
  t,
  onDownload,
}: {
  entry: SystemOfficialModMarketEntry
  busy: boolean
  t: Translate
  onDownload: (id: string) => void
}): ReactElement {
  const installed = entry.installState === 'installed'
  return (
    <SettingsCard>
      <SettingsRow
        title={entry.displayName}
        description={entry.description}
        action={<SettingsStatus>{`v${entry.version}`}</SettingsStatus>}
      >
        <Button
          variant={installed ? 'ghost' : 'outline'}
          size="sm"
          disabled={busy || installed}
          onClick={() => onDownload(entry.id)}
        >
          {t(
            installed
              ? 'modsPage.marketInstalled'
              : entry.installState === 'update-available'
                ? 'modsPage.marketUpdate'
                : 'modsPage.marketDownload'
          )}
        </Button>
      </SettingsRow>
    </SettingsCard>
  )
}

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
  const presentation = resolveModPresentation(pack, t)

  return (
    <>
      <SettingsCard>
        <SettingsRow
          title={presentation.title}
          description={presentation.description}
          action={
            <span className={styles.pills}>
              <SettingsStatus>{`v${pack.version || '—'}`}</SettingsStatus>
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
          {/* 随包官方项不能卸载；当前交付的每个官方 Mod 都必须走可操作的启停开关。 */}
          {pack.kind !== 'system' && (
            <Button variant="ghost" size="sm" disabled={busy} onClick={() => onUninstall(pack.id)}>
              {t('modsPage.uninstall')}
            </Button>
          )}
          <Switch
            size="sm"
            checked={pack.enabled}
            disabled={busy || pack.visibility === 'internal'}
            aria-label={presentation.title}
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
          modName={presentation.title}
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
  const modSettings = useModSettings()
  const { overview, market, busy, message, pendingImport } = modSettings.state
  const {
    refresh,
    scanArchive,
    downloadMarketMod,
    cancelImport,
    installPendingImport,
    setEnabled,
    uninstall,
    revokePermission,
  } = modSettings.actions
  const settingValues = useModSettingValues()
  const [dragging, setDragging] = useState(false)

  const acceptArchiveDrop = (event: DragEvent<HTMLDivElement>): void => {
    event.preventDefault()
    setDragging(false)
    const file = event.dataTransfer.files[0]
    if (!file) return
    const path = resolveDroppedFilePath(file)
    if (path) scanArchive(path)
  }

  /**
   * 完整展示 pack 清单。当前官方 pack 全部是 user；internal 只可能来自宿主私有构建注入。
   * `overview.bundled` 是不经过 pack 注册表的 Loader 内核包，不属于 Desktop 的用户 Mod 管理面。
   */
  const displayedPacks = overview?.packs ?? []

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
          </div>
        </header>

        <section className={styles.marketSection}>
          <div className={styles.sectionHeading}>
            <h2>{t('modsPage.marketTitle')}</h2>
            <p>{t('modsPage.marketDescription')}</p>
          </div>
          {market === null && <p className={styles.stateText}>{t('modsPage.marketLoading')}</p>}
          {market !== null && !market.available && (
            <p className={styles.stateText}>{t('modsPage.marketUnavailable')}</p>
          )}
          <div className={styles.modList}>
            {market?.entries.map((entry) => (
              <MarketModCard
                key={entry.id}
                entry={entry}
                busy={busy}
                t={t}
                onDownload={downloadMarketMod}
              />
            ))}
          </div>
        </section>

        <div
          className={`${styles.dropZone} ${dragging ? styles.dropZoneActive : ''}`}
          onClick={() => !busy && scanArchive()}
          onDragEnter={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragOver={(event) => event.preventDefault()}
          onDragLeave={(event) => {
            if (event.currentTarget === event.target) setDragging(false)
          }}
          onDrop={acceptArchiveDrop}
          role="button"
          tabIndex={0}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') scanArchive()
          }}
        >
          <DownloadSimpleIcon size={20} />
          <span>{t('modsPage.dropArchive')}</span>
          <small>{t('modsPage.archiveFormatHint')}</small>
        </div>

        {overview === null && <p className={styles.stateText}>{t('modsPage.loading')}</p>}
        {!!overview?.degradedReason && (
          <p className={styles.stateText}>
            {t('modsPage.registryUnavailable', { reason: overview.degradedReason })}
          </p>
        )}
        {!!message && <p className={styles.stateText}>{message}</p>}

        {overview !== null && isEmpty(displayedPacks) && (
          <p className={styles.stateText}>{t('modsPage.empty')}</p>
        )}

        <div className={styles.modList} data-tour-id="mod-configuration">
          {displayedPacks.map((pack) => (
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
      <ModImportDialog
        scan={pendingImport}
        busy={busy}
        t={t}
        onCancel={cancelImport}
        onInstall={installPendingImport}
      />
    </div>
  )
}
