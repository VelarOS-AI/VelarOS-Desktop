import { GearIcon } from '@phosphor-icons/react'
import { useState, type ReactElement } from 'react'
import { Button, IconButton, Inline, Panel, SegmentedControl, Stack, Switch } from '@velaros/ui-foundation'
import { SettingsCard, SettingsRow } from '@velaros/ui-velar'
import { useI18n } from '@/i18n'

type ButtonVariant = 'default' | 'outline' | 'secondary' | 'ghost' | 'destructive' | 'link'
type ButtonSize = 'sm' | 'default' | 'lg'

const buttonVariantOptions: { value: ButtonVariant; label: string }[] = [
  { value: 'default', label: 'default' },
  { value: 'outline', label: 'outline' },
  { value: 'secondary', label: 'secondary' },
  { value: 'ghost', label: 'ghost' },
  { value: 'destructive', label: 'destructive' },
  { value: 'link', label: 'link' },
]

const buttonSizeOptions: { value: ButtonSize; label: string }[] = [
  { value: 'sm', label: 'sm' },
  { value: 'default', label: 'md' },
  { value: 'lg', label: 'lg' },
]

const iconVariantOptions: { value: 'ghost' | 'outline'; label: string }[] = [
  { value: 'ghost', label: 'ghost' },
  { value: 'outline', label: 'outline' },
]

const iconSizeOptions: { value: 'icon-sm' | 'icon'; label: string }[] = [
  { value: 'icon-sm', label: 'icon-sm' },
  { value: 'icon', label: 'icon' },
]

export const buttonIconPlaygroundCode = `
import { useState } from 'react'
import { GearIcon } from '@phosphor-icons/react'
import { Button, IconButton, Panel, SegmentedControl, Stack, Switch } from '@velaros/ui-foundation'
import { SettingsCard, SettingsRow } from '@velaros/ui-velar'

export function ButtonIconPlayground() {
  const [variant, setVariant] = useState<'default' | 'outline' | 'secondary' | 'ghost' | 'destructive' | 'link'>('default')
  const [size, setSize] = useState<'sm' | 'default' | 'lg'>('sm')
  const [disabled, setDisabled] = useState(false)
  const [iconVariant, setIconVariant] = useState<'ghost' | 'outline'>('ghost')
  const [iconSize, setIconSize] = useState<'icon-sm' | 'icon'>('icon-sm')

  return (
    <Stack gap="md">
      <SettingsCard>
        <SettingsRow title="Button.variant" description="Maps to Button variant prop">
          <SegmentedControl value={variant} options={[...]} onChange={(v) => setVariant(v as typeof variant)} />
        </SettingsRow>
        <SettingsRow title="Button.size" description="sm | default | lg">
          <SegmentedControl value={size} options={[...]} onChange={(v) => setSize(v as typeof size)} />
        </SettingsRow>
        <SettingsRow title="disabled">
          <Switch checked={disabled} onCheckedChange={setDisabled} size="sm" tone="neutral" />
        </SettingsRow>
        <SettingsRow title="IconButton.variant">
          <SegmentedControl value={iconVariant} options={[...]} onChange={...} />
        </SettingsRow>
        <SettingsRow title="IconButton.size">
          <SegmentedControl value={iconSize} options={[...]} onChange={...} />
        </SettingsRow>
      </SettingsCard>
      <Panel variant="inset">
        <Inline gap="sm" wrap="wrap" align="center">
          <Button variant={variant} size={size} disabled={disabled}>
            Save
          </Button>
          <IconButton label="Settings" variant={iconVariant} size={iconSize} disabled={disabled}>
            <GearIcon size={18} />
          </IconButton>
        </Inline>
      </Panel>
    </Stack>
  )
}
`.trim()

export function ButtonIconPlayground(): ReactElement {
  const { locale } = useI18n()
  const isZh = locale === 'zh-CN'
  const [variant, setVariant] = useState<ButtonVariant>('default')
  const [size, setSize] = useState<ButtonSize>('sm')
  const [disabled, setDisabled] = useState(false)
  const [iconVariant, setIconVariant] = useState<'ghost' | 'outline'>('ghost')
  const [iconSize, setIconSize] = useState<'icon-sm' | 'icon'>('icon-sm')

  const buttonSizeProp = size === 'default' ? 'default' : size

  return (
    <Stack gap="md">
      <SettingsCard>
        <SettingsRow
          title={isZh ? 'Button.variant' : 'Button.variant'}
          description={isZh ? '主按钮视觉语气' : 'Primary button visual tone'}
        >
          <SegmentedControl
            value={variant}
            options={buttonVariantOptions}
            onChange={(v) => setVariant(v as ButtonVariant)}
          />
        </SettingsRow>
        <SettingsRow
          title={isZh ? 'Button.size' : 'Button.size'}
          description={isZh ? 'sm · default · lg' : 'sm · default · lg'}
        >
          <SegmentedControl
            value={size}
            options={buttonSizeOptions}
            onChange={(v) => setSize(v as ButtonSize)}
          />
        </SettingsRow>
        <SettingsRow title={isZh ? '禁用' : 'disabled'} description={isZh ? '同时作用于两个控件' : 'Applies to both controls'}>
          <Switch size="sm" tone="neutral" checked={disabled} onCheckedChange={setDisabled} />
        </SettingsRow>
        <SettingsRow title="IconButton.variant" description={isZh ? '工具栏常用 ghost / outline' : 'Toolbar ghost / outline'}>
          <SegmentedControl
            value={iconVariant}
            options={iconVariantOptions}
            onChange={(v) => setIconVariant(v as 'ghost' | 'outline')}
          />
        </SettingsRow>
        <SettingsRow title="IconButton.size" description="icon-sm · icon">
          <SegmentedControl
            value={iconSize}
            options={iconSizeOptions}
            onChange={(v) => setIconSize(v as 'icon-sm' | 'icon')}
          />
        </SettingsRow>
      </SettingsCard>
      <Panel variant="inset">
        <Inline gap="sm" wrap="wrap" align="center">
          <Button variant={variant} size={buttonSizeProp} disabled={disabled}>
            {isZh ? '保存' : 'Save'}
          </Button>
          <IconButton label={isZh ? '设置' : 'Settings'} variant={iconVariant} size={iconSize} disabled={disabled}>
            <GearIcon size={18} />
          </IconButton>
        </Inline>
      </Panel>
    </Stack>
  )
}
