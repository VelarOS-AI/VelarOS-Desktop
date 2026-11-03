import { type ReactElement, useState } from 'react'
import { TrashIcon } from '@phosphor-icons/react'

import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import { SettingsPanelDialog } from '@velaros-ai/ui/primitives/overlays/SettingsPanelDialog'
import {
  SettingsCard,
  SettingsRow,
  SettingsSection,
  SettingsStatus,
} from '@velaros-ai/ui/product/layout/Settings'
import { isEmpty } from '@velaros-ai/velaros/core'
import type { SkillRecord } from '@velaros-ai/velaros/skills/contracts'

import { useI18n } from '@/i18n/core/I18nContext'

import { useSkillSettings } from './useSkillSettings'

/** 管理本机 Skill 库；模型按需加载，聊天框可显式预选。 */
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
              (skill.builtin || skill.plugin) && (
                <SettingsStatus tone="info">
                  {skill.plugin
                    ? t('settings.skillPlugin', { name: skill.plugin })
                    : t('settings.skillOfficial')}
                </SettingsStatus>
              )
            }
          >
            {!(skill.builtin || skill.plugin) && (
              <IconButton
                size="icon-sm"
                variant="destructiveGhost"
                label={t('settings.skillRemove')}
                disabled={model.busy}
                onClick={() => setRemoval(skill)}
              >
                <TrashIcon size={16} />
              </IconButton>
            )}
          </SettingsRow>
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
