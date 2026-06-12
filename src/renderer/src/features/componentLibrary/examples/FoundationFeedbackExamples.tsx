import { type ReactElement, useState } from 'react'
import { CheckIcon, DatabaseIcon, EyeIcon, TrashIcon } from '@phosphor-icons/react'

import { Badge } from '@velaros/ui/primitives/display/Badge'
import { Text } from '@velaros/ui/primitives/display/Text'
import { Title } from '@velaros/ui/primitives/display/Title'
import { Switch } from '@velaros/ui/primitives/forms/Switch'
import { Inline } from '@velaros/ui/primitives/layout/Inline'
import { Panel } from '@velaros/ui/primitives/layout/Panel'
import { Stack } from '@velaros/ui/primitives/layout/Stack'
import { ActionCard, ActionCardIconButton } from '@velaros/ui/product/layout/ActionCard'
import { SettingsCard, SettingsRow, SettingsSection } from '@velaros/ui/product/layout/Settings'

import {
  BadgePanelPlayground,
  badgePanelPlaygroundCode,
} from '@/features/componentLibrary/playgrounds'
import { useI18n } from '@/i18n'

function MemorySaveActionCardPreview(): ReactElement {
  const { t } = useI18n()

  return (
    <ActionCard
      tone="success"
      icon={<DatabaseIcon size={17} weight="duotone" />}
      title={t('chat.memoryCardTitle')}
      description={t('chat.memoryCardDescription')}
      actions={
        <>
          <ActionCardIconButton label={t('chat.memoryCardOpen')}>
            <EyeIcon size={15} />
          </ActionCardIconButton>
          <ActionCardIconButton label={t('chat.memoryCardDelete')}>
            <TrashIcon size={15} />
          </ActionCardIconButton>
        </>
      }
    />
  )
}

export function BadgeExamples(): ReactElement {
  const { t } = useI18n()

  return (
    <Inline gap="sm" wrap="wrap">
      <Badge>{t('componentLibrary.feedbackExample.badgeReady')}</Badge>
      <Badge variant="secondary">{t('componentLibrary.feedbackExample.badgeDraft')}</Badge>
      <Badge variant="outline">{t('componentLibrary.feedbackExample.badgePreview')}</Badge>
      <Badge variant="destructive">{t('componentLibrary.feedbackExample.badgeBlocked')}</Badge>
    </Inline>
  )
}

export function PanelExamples(): ReactElement {
  const { t } = useI18n()

  return (
    <Stack gap="sm">
      <Panel variant="strong">
        <Stack gap="xs">
          <Title level={5}>{t('componentLibrary.feedbackExample.strongTitle')}</Title>
          <Text>{t('componentLibrary.feedbackExample.strongText')}</Text>
        </Stack>
      </Panel>
      <Panel variant="inset">
        <Inline gap="sm" wrap="wrap">
          <CheckIcon size={15} />
          <Text>{t('componentLibrary.feedbackExample.insetText')}</Text>
        </Inline>
      </Panel>
    </Stack>
  )
}

export function SettingsLayoutExamples(): ReactElement {
  const [enabled, setEnabled] = useState(true)
  const { t } = useI18n()

  return (
    <SettingsSection
      title={t('componentLibrary.feedbackExample.settingsSectionTitle')}
      description={t('componentLibrary.feedbackExample.settingsSectionDescription')}
    >
      <SettingsCard>
        <SettingsRow
          title={t('componentLibrary.feedbackExample.autoSaveTitle')}
          description={t('componentLibrary.feedbackExample.autoSaveDescription')}
        >
          <Switch size="sm" tone="neutral" checked={enabled} onCheckedChange={setEnabled} />
        </SettingsRow>
      </SettingsCard>
    </SettingsSection>
  )
}

export const feedbackRecommendations = [
  {
    id: 'action-card',
    title: 'Chat memory save card',
    description:
      'Same as MemorySaveCard: success tone, DatabaseIcon, compact title/description, icon-only actions with Phosphor icons.',
    preview: <MemorySaveActionCardPreview />,
    code: `// components/chat/conversation/tools/MemorySaveCard.tsx
<ActionCard
  tone="success"
  icon={<DatabaseIcon size={17} weight="duotone" />}
  title={t('chat.memoryCardTitle')}
  description={detail}
  actions={...}
/>`,
  },
]

export { BadgePanelPlayground, badgePanelPlaygroundCode }
