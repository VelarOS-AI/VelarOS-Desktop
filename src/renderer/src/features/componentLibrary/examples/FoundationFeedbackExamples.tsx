import { type ReactElement,useState } from 'react'
import { DatabaseIcon, EyeIcon, TrashIcon } from '@phosphor-icons/react'
import { CheckIcon } from 'lucide-react'

import { Badge, Inline, Panel, Stack, Switch, Text, Title } from '@velaros/ui-foundation'
import {
  ActionCard,
  ActionCardIconButton,
  SettingsCard,
  SettingsRow,
  SettingsSection,
} from '@velaros/ui-velar'

import { useIsChinese } from '@/features/componentLibrary/examples/foundationExampleHooks'
import {
  BadgePanelPlayground,
  badgePanelPlaygroundCode,
} from '@/features/componentLibrary/playgrounds'
import { useI18n } from '@/i18n/core/I18nProvider'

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
  const isZh = useIsChinese()

  return (
    <Inline gap="sm" wrap="wrap">
      <Badge>{isZh ? '就绪' : 'Ready'}</Badge>
      <Badge variant="secondary">{isZh ? '草稿' : 'Draft'}</Badge>
      <Badge variant="outline">{isZh ? '预览' : 'Preview'}</Badge>
      <Badge variant="destructive">{isZh ? '阻塞' : 'Blocked'}</Badge>
    </Inline>
  )
}

export function PanelExamples(): ReactElement {
  const isZh = useIsChinese()

  return (
    <Stack gap="sm">
      <Panel variant="strong">
        <Stack gap="xs">
          <Title level={5}>{isZh ? '强面板' : 'Strong panel'}</Title>
          <Text>{isZh ? '用于主要分组内容。' : 'Use for primary grouped content.'}</Text>
        </Stack>
      </Panel>
      <Panel variant="inset">
        <Inline gap="sm" wrap="wrap">
          <CheckIcon size={15} />
          <Text>
            {isZh ? '内嵌表面让次级状态保持安静。' : 'Inset surfaces keep secondary states quiet.'}
          </Text>
        </Inline>
      </Panel>
    </Stack>
  )
}

export function SettingsLayoutExamples(): ReactElement {
  const [enabled, setEnabled] = useState(true)
  const isZh = useIsChinese()

  return (
    <SettingsSection
      title={isZh ? '模型设置' : 'Model settings'}
      description={
        isZh ? '设置页使用统一 section、card 和 row。' : 'Settings use section, card and row.'
      }
    >
      <SettingsCard>
        <SettingsRow
          title={isZh ? '自动保存' : 'Auto save'}
          description={isZh ? '运行完成后保存会话状态。' : 'Persist session state after runs.'}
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
