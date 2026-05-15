import { type ReactElement,useState } from 'react'

import {
  Badge,
  Inline,
  Panel,
  Paragraph,
  SegmentedControl,
  Stack,
  Switch,
  Text,
} from '@velaros/ui-foundation'
import { SettingsCard, SettingsRow } from '@velaros/ui-velar'

import { useI18n } from '@/i18n/core/I18nProvider'

type BadgeVariant = 'default' | 'secondary' | 'outline' | 'destructive'
type PanelVariant = 'default' | 'muted' | 'strong' | 'inset'

const badgeVariantOptions: Array<{ value: BadgeVariant; label: string }> = [
  { value: 'default', label: 'default' },
  { value: 'secondary', label: 'secondary' },
  { value: 'outline', label: 'outline' },
  { value: 'destructive', label: 'destructive' },
]

const panelVariantOptions: Array<{ value: PanelVariant; label: string }> = [
  { value: 'default', label: 'default' },
  { value: 'muted', label: 'muted' },
  { value: 'strong', label: 'strong' },
  { value: 'inset', label: 'inset' },
]

export const badgePanelPlaygroundCode = `
// Badge + Panel: drive variant props from local state (same pattern as settings cards).
`.trim()

export function BadgePanelPlayground(): ReactElement {
  const { locale } = useI18n()
  const isZh = locale === 'zh-CN'
  const [badgeVariant, setBadgeVariant] = useState<BadgeVariant>('default')
  const [panelVariant, setPanelVariant] = useState<PanelVariant>('inset')
  const [showDot, setShowDot] = useState(false)

  return (
    <Stack gap="md">
      <SettingsCard>
        <SettingsRow title="Badge.variant" description={isZh ? '徽标语气' : 'Badge tone'}>
          <SegmentedControl
            value={badgeVariant}
            options={badgeVariantOptions}
            onChange={(v) => setBadgeVariant(v)}
          />
        </SettingsRow>
        <SettingsRow
          title="Panel.variant"
          description={isZh ? '面板底色与边框' : 'Panel surface + border'}
        >
          <SegmentedControl
            value={panelVariant}
            options={panelVariantOptions}
            onChange={(v) => setPanelVariant(v)}
          />
        </SettingsRow>
        <SettingsRow
          title={isZh ? '内层布局' : 'Inner layout'}
          description={
            isZh ? '开：Inline 并排；关：Stack 纵向' : 'On: Inline row; off: Stack column'
          }
        >
          <Switch size="sm" tone="neutral" checked={showDot} onCheckedChange={setShowDot} />
        </SettingsRow>
      </SettingsCard>
      <Panel variant={panelVariant}>
        {showDot ? (
          <Inline gap="sm" align="center" wrap="wrap">
            <Badge variant={badgeVariant}>{isZh ? '就绪' : 'Ready'}</Badge>
            <Text tone="secondary">{isZh ? '次要说明文案' : 'Secondary caption'}</Text>
          </Inline>
        ) : (
          <Stack gap="xs">
            <Badge variant={badgeVariant}>{isZh ? '就绪' : 'Ready'}</Badge>
            <Paragraph tone="secondary" spacing="none">
              {isZh ? 'Stack 内垂直排布' : 'Stacked layout'}
            </Paragraph>
          </Stack>
        )}
      </Panel>
    </Stack>
  )
}
