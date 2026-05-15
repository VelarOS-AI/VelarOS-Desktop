import { type ReactElement,useState } from 'react'

import { Center, Panel, SegmentedControl, Stack, Switch } from '@velaros/ui-foundation'
import { SettingsCard, SettingsRow } from '@velaros/ui-velar'

import type { VelarSailMarkMotion, VelarSailMarkSize } from '@components/brand'
import { VelarSailMark } from '@components/brand'
import { useIsChinese } from '@/features/componentLibrary/examples/foundationExampleHooks'

const velarSailSizeOptions: Array<{ value: VelarSailMarkSize; label: string }> = [
  { value: 'tiny', label: 'tiny' },
  { value: 'small', label: 'small' },
  { value: 'large', label: 'large' },
]

const velarSailMotionOptions: Array<{ value: VelarSailMarkMotion; label: string }> = [
  { value: 'intro', label: 'intro' },
  { value: 'steady', label: 'steady' },
  { value: 'still', label: 'still' },
]

export const velarSailPlaygroundCode = `
import { useState } from 'react'
import { VelarSailMark } from '@components/brand'
import type { VelarSailMarkMotion, VelarSailMarkSize } from '@components/brand'
import { Center, Panel, SegmentedControl, Stack, Switch } from '@velaros/ui-foundation'
import { SettingsCard, SettingsRow } from '@velaros/ui-velar'

export function VelarSailMarkPlayground() {
  const [size, setSize] = useState<VelarSailMarkSize>('small')
  const [motion, setMotion] = useState<VelarSailMarkMotion>('steady')
  const [animated, setAnimated] = useState(true)
  const [decorative, setDecorative] = useState(true)

  return (
    <Stack gap="md">
      <SettingsCard>
        <SettingsRow title="Size" description="tiny | small | large">
          <SegmentedControl
            value={size}
            options={[
              { value: 'tiny', label: 'tiny' },
              { value: 'small', label: 'small' },
              { value: 'large', label: 'large' },
            ]}
            onChange={(value) => setSize(value as VelarSailMarkSize)}
          />
        </SettingsRow>
        <SettingsRow title="Motion" description="Honoured when animated is true">
          <SegmentedControl
            value={motion}
            options={[
              { value: 'intro', label: 'intro' },
              { value: 'steady', label: 'steady' },
              { value: 'still', label: 'still' },
            ]}
            onChange={(value) => setMotion(value as VelarSailMarkMotion)}
          />
        </SettingsRow>
        <SettingsRow title="Animated" description="false forces still motion">
          <Switch size="sm" tone="neutral" checked={animated} onCheckedChange={setAnimated} />
        </SettingsRow>
        <SettingsRow title="Decorative" description="false exposes role=img + aria-label">
          <Switch size="sm" tone="neutral" checked={decorative} onCheckedChange={setDecorative} />
        </SettingsRow>
      </SettingsCard>
      <Panel variant="inset">
        <Center className="min-h-32 py-4">
          <VelarSailMark size={size} motion={motion} animated={animated} decorative={decorative} />
        </Center>
      </Panel>
    </Stack>
  )
}
`

export function VelarSailMarkPlayground(): ReactElement {
  const [size, setSize] = useState<VelarSailMarkSize>('small')
  const [motion, setMotion] = useState<VelarSailMarkMotion>('steady')
  const [animated, setAnimated] = useState(true)
  const [decorative, setDecorative] = useState(true)
  const isZh = useIsChinese()

  return (
    <Stack gap="md">
      <SettingsCard>
        <SettingsRow
          title={isZh ? '尺寸' : 'Size'}
          description={
            isZh
              ? 'tiny：侧栏收起；small：空状态；large：开屏与大型留白。'
              : 'tiny: collapsed rail; small: empty states; large: splash surfaces.'
          }
        >
          <SegmentedControl
            value={size}
            options={velarSailSizeOptions}
            onChange={(value) => setSize(value)}
          />
        </SettingsRow>
        <SettingsRow
          title={isZh ? '动画形态' : 'Motion'}
          description={
            isZh
              ? '仅在 animated 为 true 时生效；关闭动画后内部固定为 still。'
              : 'Applied when animated is true; turning animation off pins still frames.'
          }
        >
          <SegmentedControl
            value={motion}
            options={velarSailMotionOptions}
            onChange={(value) => setMotion(value)}
          />
        </SettingsRow>
        <SettingsRow
          title={isZh ? '启用动画' : 'Animated'}
          description={
            isZh ? '对应 VelarSailMark 的 animated prop。' : 'Maps to the animated prop.'
          }
        >
          <Switch size="sm" tone="neutral" checked={animated} onCheckedChange={setAnimated} />
        </SettingsRow>
        <SettingsRow
          title={isZh ? '仅装饰（隐藏读屏）' : 'Decorative'}
          description={
            isZh
              ? '关闭后以 role="img" 与 aria-label 暴露给辅助技术。'
              : 'When false, exposes role="img" and aria-label for assistive tech.'
          }
        >
          <Switch size="sm" tone="neutral" checked={decorative} onCheckedChange={setDecorative} />
        </SettingsRow>
      </SettingsCard>
      <Panel variant="inset">
        <Center className="min-h-32 py-4">
          <VelarSailMark size={size} motion={motion} animated={animated} decorative={decorative} />
        </Center>
      </Panel>
    </Stack>
  )
}

export const velarSailRecommendations = [
  {
    id: 'startup-intro',
    title: 'Startup splash (intro)',
    description:
      'StartupIntro in RootRuntime.tsx places the mark inside appStartupSailScene with no props—defaults are large size and intro motion while the startup shell runs.',
    preview: (
      <Center className="p-3">
        <VelarSailMark size="large" motion="intro" animated decorative />
      </Center>
    ),
    code: `// RootRuntime.tsx — StartupIntro
<div className={className} aria-busy={!isReady}>
  <div className="appStartupSailScene">
    <VelarSailMark />
  </div>
  {/* progress + wordmark follow */}
</div>`,
  },
  {
    id: 'sidebar-tiny',
    title: 'Collapsed sidebar mark',
    description:
      'SidebarHeader shows a tiny steady mark inside the ghost brand Button when the rail is collapsed.',
    preview: (
      <Center className="p-3">
        <VelarSailMark size="tiny" motion="steady" showWaves={false} animated decorative />
      </Center>
    ),
    code: `// components/shell/sidebar/SidebarHeader.tsx
<Button variant="ghost" size={collapsed ? 'icon-sm' : 'sm'} className={cx('brandButton', collapsed && 'collapsed')} ...>
  {collapsed ? (
    <VelarSailMark className={styles.collapsedBrandMark} motion="steady" showWaves={false} size="tiny" />
  ) : (
    <p className={styles.brandTitle}>VelarOS</p>
  )}
</Button>`,
  },
  {
    id: 'empty-state-small',
    title: 'Chat empty state',
    description:
      'EmptyState stacks a small steady mark at the top of a centered Stack, above WorkspaceSessionControl.',
    preview: (
      <Center className="p-3">
        <VelarSailMark motion="steady" size="small" animated decorative />
      </Center>
    ),
    code: `// components/chat/panes/EmptyState.tsx
<Stack className={styles.root} align="center" gap="lg">
  <VelarSailMark className={styles.brandMark} motion="steady" size="small" />
  <WorkspaceSessionControl
    sessionId={sessionId}
    refreshKey={refreshKey}
    mode={workspaceControl?.mode ?? 'add-only'}
    readOnly={workspaceControl?.readOnly}
    showAddButton={workspaceControl?.showAddButton}
    variant={workspaceControl?.variant}
  />
</Stack>`,
  },
]
