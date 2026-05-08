import type { CSSProperties, ReactElement } from 'react'
import { Badge, Inline, Stack } from '@/components/ui'
import { useI18n } from '@/i18n'
import type { ComponentLibraryEntry } from '@/features/componentLibrary/models/componentLibraryTypes'

interface TokenSpec {
  name: string
  value: string
  role: {
    en: string
    zh: string
  }
  swatch?: string
}

const uiScaleTokens: TokenSpec[] = [
  {
    name: '--ui-font-title-lg',
    value: '22px',
    role: { en: 'Page and panel titles', zh: '页面和面板标题' },
  },
  {
    name: '--ui-font-body-md',
    value: '14px',
    role: { en: 'Dense panel emphasis', zh: '密集面板强调文字' },
  },
  { name: '--ui-font-body', value: '13px', role: { en: 'Default app copy', zh: '默认应用正文' } },
  {
    name: '--ui-font-caption',
    value: '11px',
    role: { en: 'Metadata and quiet labels', zh: '元数据和低强调标签' },
  },
  {
    name: '--ui-line-xs',
    value: '1.35',
    role: { en: 'Very compact metadata', zh: '极紧凑元数据' },
  },
  {
    name: '--ui-line-tight',
    value: '1.2',
    role: { en: 'Single-line transient feedback', zh: '单行即时反馈' },
  },
  {
    name: '--ui-control-height-sm',
    value: '36px',
    role: { en: 'Default compact controls', zh: '默认紧凑控件' },
  },
  {
    name: '--ui-radius-control',
    value: '8px',
    role: { en: 'Buttons, fields and panels', zh: '按钮、字段和面板' },
  },
  {
    name: '--ui-space-page',
    value: '16px',
    role: { en: 'Main window page padding', zh: '主窗口页面边距' },
  },
]

const surfaceTokens: TokenSpec[] = [
  {
    name: '--background',
    value: '#ffffff',
    role: { en: 'Main app base', zh: '主应用底色' },
    swatch: 'var(--background)',
  },
  {
    name: '--background-panel',
    value: '#f7f7f8',
    role: { en: 'Quiet panel surfaces', zh: '低强调面板表面' },
    swatch: 'var(--background-panel)',
  },
  {
    name: '--border',
    value: 'rgba(15,15,15,.09)',
    role: { en: 'Default separators', zh: '默认分隔线' },
    swatch: 'var(--border)',
  },
  {
    name: '--status-blue',
    value: '#2563eb',
    role: { en: 'Active or running', zh: '激活或运行中' },
    swatch: 'var(--status-blue)',
  },
  {
    name: '--status-green',
    value: '#15803d',
    role: { en: 'Success', zh: '成功' },
    swatch: 'var(--status-green)',
  },
  {
    name: '--status-red',
    value: '#dc2626',
    role: { en: 'Destructive or failed', zh: '破坏性或失败' },
    swatch: 'var(--status-red)',
  },
]

const workbenchTokens: TokenSpec[] = [
  {
    name: '--workbench-bg',
    value: '#f4f5f7',
    role: { en: 'Editor app background', zh: '编辑器应用背景' },
    swatch: '#f4f5f7',
  },
  {
    name: '--workbench-surface',
    value: '#ffffff',
    role: { en: 'File panes and editor cards', zh: '文件面板和编辑器卡片' },
    swatch: '#ffffff',
  },
  {
    name: '--workbench-toolbar',
    value: '#f5f6f8',
    role: { en: 'Dense toolbars', zh: '密集工具栏' },
    swatch: '#f5f6f8',
  },
  {
    name: '--workbench-border',
    value: '#dfe3eb',
    role: { en: 'IDE separators', zh: 'IDE 分隔线' },
    swatch: '#dfe3eb',
  },
  {
    name: '--workbench-active',
    value: '#dfe8ff',
    role: { en: 'Selected files and tabs', zh: '选中文件和标签' },
    swatch: '#dfe8ff',
  },
  {
    name: '--workbench-focus',
    value: '#6a9cff',
    role: { en: 'Keyboard focus and active line', zh: '键盘焦点和活动行' },
    swatch: '#6a9cff',
  },
]

function useIsChinese(): boolean {
  return useI18n().locale === 'zh-CN'
}

function TokenRow({ token }: { token: TokenSpec }): ReactElement {
  const isZh = useIsChinese()
  const swatchStyle = token.swatch
    ? ({ '--library-token-swatch': token.swatch } as CSSProperties)
    : undefined

  return (
    <div data-library-token-row>
      {token.swatch ? (
        <span
          data-library-token-swatch
          data-outline={token.value === '#ffffff' ? 'true' : undefined}
          style={swatchStyle}
        />
      ) : null}
      <code>{token.name}</code>
      <span>{token.value}</span>
      <span>{isZh ? token.role.zh : token.role.en}</span>
    </div>
  )
}

function TokenMatrix({ label, tokens }: { label: string; tokens: TokenSpec[] }): ReactElement {
  const isZh = useIsChinese()

  return (
    <div data-library-token-group>
      <Inline gap="sm" wrap="wrap">
        <Badge variant="secondary">{label}</Badge>
        <Badge variant="outline">
          {tokens.length}
          {isZh ? ' 个变量' : ' tokens'}
        </Badge>
      </Inline>
      <div data-library-token-list>
        {tokens.map((token) => (
          <TokenRow key={token.name} token={token} />
        ))}
      </div>
    </div>
  )
}

function UiTokenExamples(): ReactElement {
  const isZh = useIsChinese()

  return (
    <div data-library-token-sample>
      <TokenMatrix
        label={isZh ? '字体、密度和圆角' : 'Type, density and radius'}
        tokens={uiScaleTokens}
      />
    </div>
  )
}

function SurfaceTokenExamples(): ReactElement {
  const isZh = useIsChinese()

  return (
    <div data-library-token-sample>
      <TokenMatrix label={isZh ? '表面和状态' : 'Surface and status'} tokens={surfaceTokens} />
    </div>
  )
}

function WorkbenchTokenExamples(): ReactElement {
  const isZh = useIsChinese()

  return (
    <div data-library-token-sample data-domain="workbench">
      <div data-library-token-scope>
        <Badge variant="secondary">{isZh ? '作用域' : 'Scoped'}</Badge>
        <span>
          {isZh
            ? '定义在 Workbench 根节点上，仅供编辑器视觉域内部消费。'
            : 'Defined on the Workbench root and consumed only inside editor-domain surfaces.'}
        </span>
      </div>
      <TokenMatrix
        label={isZh ? 'Workbench 视觉域' : 'Workbench visual domain'}
        tokens={workbenchTokens}
      />
    </div>
  )
}

export const tokenComponentEntries: ComponentLibraryEntry[] = [
  {
    id: 'ui-foundation-tokens',
    name: 'UI Foundation Tokens',
    layer: 'Token',
    status: 'ready',
    domain: 'Main window + shared UI',
    source: 'index.css :root --ui-*',
    usage:
      'Use for shared typography, spacing, radius and control density across UI and business components.',
    avoid: 'Avoid one-off px values for repeated component sizing; add or reuse a token first.',
    examples: [{ id: 'ui-token-scale', label: 'Token scale', node: <UiTokenExamples /> }],
  },
  {
    id: 'surface-status-tokens',
    name: 'Surface / Status Tokens',
    layer: 'Token',
    status: 'ready',
    domain: 'Main window',
    source: 'index.css :root semantic tokens',
    usage: 'Use semantic surface, border and status tokens before choosing raw color values.',
    avoid: 'Avoid encoding status colors inside individual components or feature CSS modules.',
    examples: [{ id: 'surface-token-scale', label: 'Color scale', node: <SurfaceTokenExamples /> }],
  },
  {
    id: 'workbench-scoped-tokens',
    name: 'Workbench Scoped Tokens',
    layer: 'Token',
    status: 'candidate',
    domain: 'Workbench / editor window',
    source: 'WorkbenchPage.module.css .root --workbench-*',
    usage:
      'Use only under the workbench root scope for IDE-like dense panes, trees, tabs and editor chrome.',
    avoid:
      'Avoid consuming --workbench-* in chat, settings, shell or main-window business components.',
    examples: [
      {
        id: 'workbench-token-scale',
        label: 'Scoped token scale',
        node: <WorkbenchTokenExamples />,
      },
    ],
  },
]
