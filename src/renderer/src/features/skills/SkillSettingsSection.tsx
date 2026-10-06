import { type ReactElement, useState } from 'react'

import { isEmpty } from '@velaros-ai/core'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsStatus,
} from '@velaros-ai/ui/product/layout/Settings'
import type { SkillRecord } from '@velaros-ai/velaros/skills/contracts'

import { useI18n } from '@/i18n'

import { useSkillSettings } from './useSkillSettings'

/** 按包管理扩展，标准依赖自动可用，外部能力由用户逐项授权。 */
export function SkillSettingsSection(): ReactElement {
  const { t } = useI18n()
  const model = useSkillSettings()
  const [directory, setDirectory] = useState<string>()
  const [allowScripts, setAllowScripts] = useState(false)
  const [removal, setRemoval] = useState<SkillRecord>()
  const pick = async (): Promise<void> => {
    const path = await model.pick()
    if (path) {
      setAllowScripts(false)
      setDirectory(path)
    }
  }
  const install = async (): Promise<void> => {
    if (directory && (await model.install(directory, allowScripts))) setDirectory(undefined)
  }
  const remove = async (): Promise<void> => {
    if (removal && (await model.remove(removal.manifest.name))) setRemoval(undefined)
  }
  return (
    <SettingsSection
      title={t('settings.tabSkills')}
      description={t('settings.skillsDescription')}
      titleAddon={
        <Button size="sm" disabled={model.busy} onClick={() => void pick()}>
          {t('settings.skillInstall')}
        </Button>
      }
    >
      {model.loading && <SettingsStatus>{t('settings.skillsLoading')}</SettingsStatus>}
      {!model.loading && isEmpty(model.skills) && (
        <SettingsCard>
          <SettingsRow title={t('settings.skillsEmpty')} />
        </SettingsCard>
      )}
      {model.skills.map((skill) => (
        <SettingsCard key={skill.manifest.name}>
          <SettingsRow
            title={`${skill.manifest.name} · ${skill.manifest.version}`}
            description={skill.manifest.description}
            action={
              <Button
                size="sm"
                variant="destructiveGhost"
                disabled={model.busy}
                onClick={() => setRemoval(skill)}
              >
                {t('settings.skillRemove')}
              </Button>
            }
          >
            <Switch
              size="sm"
              aria-label={t('settings.skillEnabled')}
              checked={skill.enabled}
              disabled={model.busy}
              onCheckedChange={(enabled) => void model.configure(skill, enabled, skill.grants)}
            />
          </SettingsRow>
          {!isEmpty(skill.manifest.contribution.packages) && (
            <SettingsRow
              title={t('settings.skillPackages')}
              description={skill.manifest.contribution.packages.join(', ')}
            />
          )}
          {skill.manifest.contribution.capabilities.map((capability) => (
            <SettingsRow
              key={capability.module}
              title={capability.module}
              description={t('settings.skillGrantHint')}
            >
              <Switch
                size="sm"
                aria-label={t('settings.skillGrant', { name: capability.module })}
                checked={skill.grants.includes(capability.module)}
                disabled={model.busy}
                onCheckedChange={(granted) =>
                  void model.configure(
                    skill,
                    skill.enabled,
                    granted
                      ? [...skill.grants, capability.module]
                      : skill.grants.filter((name) => name !== capability.module)
                  )
                }
              />
            </SettingsRow>
          ))}
        </SettingsCard>
      ))}
      <SettingsPanelDialog
        open={!!directory}
        onOpenChange={(open) => {
          if (!open && !model.busy) setDirectory(undefined)
        }}
        title={t('settings.skillInstall')}
        description={directory ?? ''}
        size="md"
        chroming="soft"
        footer={
          <>
            <Button
              size="sm"
              variant="outline"
              onClick={() => (model.installation ? void model.cancel() : setDirectory(undefined))}
            >
              {t('common.cancel')}
            </Button>
            <Button size="sm" disabled={model.busy} onClick={() => void install()}>
              {t(model.installation ? 'settings.skillInstalling' : 'settings.skillInstall')}
            </Button>
          </>
        }
      >
        <SettingsRow
          title={t('settings.skillScripts')}
          description={t('settings.skillScriptsHint')}
        >
          <Switch
            size="sm"
            checked={allowScripts}
            disabled={model.busy}
            onCheckedChange={setAllowScripts}
          />
        </SettingsRow>
      </SettingsPanelDialog>
      <SettingsPanelDialog
        open={!!removal}
        onOpenChange={(open) => {
          if (!open) setRemoval(undefined)
        }}
        title={t('settings.skillRemove')}
        description={t('settings.skillRemoveHint', { name: removal?.manifest.name ?? '' })}
        size="md"
        chroming="soft"
        footer={
          <>
            <Button
              size="sm"
              variant="outline"
              disabled={model.busy}
              onClick={() => setRemoval(undefined)}
            >
              {t('common.cancel')}
            </Button>
            <Button
              size="sm"
              variant="destructive"
              disabled={model.busy}
              onClick={() => void remove()}
            >
              {t('settings.skillRemove')}
            </Button>
          </>
        }
      >
        {null}
      </SettingsPanelDialog>
    </SettingsSection>
  )
}
