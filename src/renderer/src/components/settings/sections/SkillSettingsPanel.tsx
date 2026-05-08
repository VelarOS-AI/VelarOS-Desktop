import type { ReactElement } from 'react'
import { SkillManagementPanel } from '@/components/business/skill'
import { useSkillSettings } from '@/hooks/settings/skill/useSkillSettings'

export function SkillSettingsPanel(): ReactElement {
  const skillSettings = useSkillSettings()

  return <SkillManagementPanel {...skillSettings} />
}
