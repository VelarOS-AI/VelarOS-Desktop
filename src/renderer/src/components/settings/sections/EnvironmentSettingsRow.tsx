import { BracketsCurlyIcon } from '@phosphor-icons/react/dist/csr/BracketsCurly'
import { CaretDownIcon } from '@phosphor-icons/react/dist/csr/CaretDown'
import { CheckCircleIcon } from '@phosphor-icons/react/dist/csr/CheckCircle'
import { ClockIcon } from '@phosphor-icons/react/dist/csr/Clock'
import { CodeIcon } from '@phosphor-icons/react/dist/csr/Code'
import { FilmStripIcon } from '@phosphor-icons/react/dist/csr/FilmStrip'
import { MagnifyingGlassIcon } from '@phosphor-icons/react/dist/csr/MagnifyingGlass'
import { MinusCircleIcon } from '@phosphor-icons/react/dist/csr/MinusCircle'
import { PackageIcon } from '@phosphor-icons/react/dist/csr/Package'
import { TerminalIcon } from '@phosphor-icons/react/dist/csr/Terminal'
import { useState, type ReactElement } from 'react'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { AnchoredPopover } from '@velaros-ai/ui/primitives/overlays/AnchoredPopover'
import { SettingsRow } from '@velaros-ai/ui/product/layout/Settings'

import { useEnvironmentSettings } from '@/hooks/settings/useEnvironmentSettings'
import { useI18n } from '@/i18n/core/I18nContext'
import styles from '@/styles/components/settings/EnvironmentSettingsRow.module.css'

const tools = [
  { tool: 'bash', name: 'Bash', icon: TerminalIcon, hint: 'settings.environmentBash' },
  { tool: 'python3', name: 'Python', icon: CodeIcon, hint: 'settings.environmentPython' },
  { tool: 'rg', name: 'ripgrep', icon: MagnifyingGlassIcon, hint: 'settings.environmentSearch' },
  { tool: 'jq', name: 'jq', icon: BracketsCurlyIcon, hint: 'settings.environmentJson' },
  { tool: 'uv', name: 'uv', icon: PackageIcon, hint: 'settings.environmentUv' },
  { tool: 'ffmpeg', name: 'FFmpeg', icon: FilmStripIcon, hint: 'settings.environmentMedia' },
] as const

export function EnvironmentSettingsRow(): Nullable<ReactElement> {
  const { t } = useI18n()
  const { environment, setup, updating, setEnvironment } = useEnvironmentSettings()
  const [open, setOpen] = useState(false)
  if (!environment || !setup) return null

  const enabled = setup.enabled !== false
  const availability = new Map(environment.map(({ tool, available }) => [tool, available]))
  const detected = tools.filter(({ tool }) => availability.has(tool))
  const ready = detected.filter(({ tool }) => availability.get(tool))
  const missing = detected.filter(({ tool }) => !availability.get(tool))
  const groups = [
    {
      label: t('settings.environmentReady'),
      tone: styles.ready,
      items: ready,
      icon: CheckCircleIcon,
    },
    {
      label: t(enabled ? 'settings.environmentDemand' : 'settings.environmentMissing'),
      items: missing,
      tone: undefined,
      icon: enabled ? ClockIcon : MinusCircleIcon,
    },
  ]
  return (
    <SettingsRow title={t('settings.environmentAuto')} description={t('settings.environmentHint')}>
      {detected.length > 0 && (
        <AnchoredPopover
          role="dialog"
          open={open}
          onOpenChange={setOpen}
          side="bottom"
          align="end"
          sideOffset={6}
          widthStrategy="content"
          className={styles.panel}
          aria-label={t('settings.environmentTitle')}
          anchor={({ getAnchorProps }) => (
            <Button
              {...getAnchorProps<HTMLButtonElement>()}
              aria-haspopup="dialog"
              variant="ghost"
              size="sm"
              className={styles.summary}
            >
              {t('settings.environmentSummary', { ready: ready.length, total: detected.length })}
              <CaretDownIcon size={12} weight="bold" aria-hidden="true" />
            </Button>
          )}
        >
          {groups.map(
            ({ label, items, tone, icon: Status }) =>
              items.length > 0 && (
                <section key={label} aria-label={label} className={styles.group}>
                  <div className={styles.heading}>
                    <Status size={15} weight="fill" aria-hidden="true" className={tone} />
                    {label}
                  </div>
                  <div className={styles.grid}>
                    {items.map(({ name, icon: Icon, hint }) => (
                      <div key={name} className={styles.tool}>
                        <span className={styles.symbol}>
                          <Icon size={18} aria-hidden="true" />
                        </span>
                        <div>
                          <div className={styles.name}>{name}</div>
                          <div className={styles.hint}>{t(hint)}</div>
                        </div>
                      </div>
                    ))}
                  </div>
                </section>
              )
          )}
        </AnchoredPopover>
      )}
      <Switch
        aria-label={t('settings.environmentAuto')}
        checked={enabled}
        disabled={updating}
        onCheckedChange={(value) => void setEnvironment(value)}
      />
    </SettingsRow>
  )
}
