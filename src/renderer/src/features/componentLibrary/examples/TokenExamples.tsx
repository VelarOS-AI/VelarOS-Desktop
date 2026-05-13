import type { CSSProperties, ReactElement } from 'react'
import { useCallback, useLayoutEffect, useMemo, useState } from 'react'
import { Badge, Inline, Stack } from '@velaros/ui-foundation'
import { useI18n } from '@/i18n'
import type { ComponentLibraryEntry } from '@/features/componentLibrary/models/componentLibraryTypes'
import workbenchPageStyles from '@/styles/features/workbench/WorkbenchPage.module.css'

interface TokenMeta {
  name: string
  role: {
    en: string
    zh: string
  }
  /** Swatch column uses `background: var(--name)`; only for tokens that resolve to colors. */
  hasSwatch?: boolean
  /** Hairline border on very light swatches (e.g. white). */
  lightSwatch?: boolean
}

function readCustomProperties(element: Element, names: readonly string[]): Record<string, string> {
  const computed = getComputedStyle(element)
  const out: Record<string, string> = {}
  for (const name of names) {
    out[name] = computed.getPropertyValue(name).trim()
  }
  return out
}

const uiScaleTokens: readonly TokenMeta[] = [
  {
    name: '--ui-font-title-xl',
    role: { en: 'Hero and startup titles', zh: '开屏与主视觉标题' },
  },
  {
    name: '--ui-font-title-lg',
    role: { en: 'Page and panel titles', zh: '页面和面板标题' },
  },
  {
    name: '--ui-font-heading',
    role: { en: 'Section and card headings', zh: '区块与卡片标题' },
  },
  {
    name: '--ui-font-body-md',
    role: { en: 'Dense panel emphasis', zh: '密集面板强调文字' },
  },
  {
    name: '--ui-font-body',
    role: { en: 'Default app copy', zh: '默认应用正文' },
  },
  {
    name: '--ui-font-body-sm',
    role: { en: 'Table rows and compact UI', zh: '表格行与紧凑界面' },
  },
  {
    name: '--ui-font-caption',
    role: { en: 'Metadata and quiet labels', zh: '元数据和低强调标签' },
  },
  {
    name: '--ui-line-default',
    role: { en: 'Paragraphs and descriptions', zh: '段落与说明' },
  },
  {
    name: '--ui-line-compact',
    role: { en: 'Stacked labels and lists', zh: '堆叠标签与列表' },
  },
  {
    name: '--ui-control-height-sm',
    role: { en: 'Default compact controls', zh: '默认紧凑控件' },
  },
  {
    name: '--ui-control-height-xs',
    role: { en: 'Inline chips and toolbars', zh: '内联芯片与工具条' },
  },
  {
    name: '--ui-radius-panel',
    role: { en: 'Settings cards and dialogs', zh: '设置卡片与对话框' },
  },
  {
    name: '--ui-radius-control',
    role: { en: 'Buttons, fields and inset panels', zh: '按钮、字段与内嵌面板' },
  },
  {
    name: '--ui-space-page',
    role: { en: 'Main window page padding', zh: '主窗口页面边距' },
  },
  {
    name: '--ui-space-control-x',
    role: { en: 'Horizontal padding inside controls', zh: '控件内水平内边距' },
  },
]

const surfaceTokens: readonly TokenMeta[] = [
  {
    name: '--background',
    role: { en: 'Main app base', zh: '主应用底色' },
    hasSwatch: true,
    lightSwatch: true,
  },
  {
    name: '--foreground',
    role: { en: 'Primary text', zh: '主文案' },
    hasSwatch: true,
  },
  {
    name: '--muted-foreground',
    role: { en: 'Secondary and helper text', zh: '次要说明文字' },
    hasSwatch: true,
  },
  {
    name: '--background-panel',
    role: { en: 'Quiet panel surfaces', zh: '低强调面板表面' },
    hasSwatch: true,
  },
  {
    name: '--border',
    role: { en: 'Default separators', zh: '默认分隔线' },
    hasSwatch: true,
  },
  {
    name: '--border-strong',
    role: { en: 'Emphasized outlines', zh: '强调轮廓' },
    hasSwatch: true,
  },
  {
    name: '--status-blue',
    role: { en: 'Active or running', zh: '激活或运行中' },
    hasSwatch: true,
  },
  {
    name: '--status-blue-soft',
    role: { en: 'Info surfaces', zh: '信息提示浅底' },
    hasSwatch: true,
  },
  {
    name: '--status-green',
    role: { en: 'Success', zh: '成功' },
    hasSwatch: true,
  },
  {
    name: '--status-amber',
    role: { en: 'Warning', zh: '警告' },
    hasSwatch: true,
  },
  {
    name: '--status-red',
    role: { en: 'Destructive or failed', zh: '破坏性或失败' },
    hasSwatch: true,
  },
  {
    name: '--shadow-xs',
    role: { en: 'Subtle elevation', zh: '轻微浮起' },
  },
]

const workbenchTokens: readonly TokenMeta[] = [
  {
    name: '--workbench-bg',
    role: { en: 'Editor root (= --background)', zh: '工作台根表面（对齐 --background）' },
    hasSwatch: true,
  },
  {
    name: '--workbench-surface',
    role: {
      en: 'Panes (= --card, matches main elevated surfaces)',
      zh: '侧栏卡片（对齐 --card，与主界面浮层一致）',
    },
    hasSwatch: true,
    lightSwatch: true,
  },
  {
    name: '--workbench-toolbar',
    role: {
      en: 'Toolbars (= --background-panel, matches shell strips)',
      zh: '顶部工具条（对齐 --background-panel）',
    },
    hasSwatch: true,
  },
  {
    name: '--workbench-border',
    role: { en: 'Workbench chrome borders (= --border)', zh: '工作台分隔线（对齐 --border）' },
    hasSwatch: true,
  },
  {
    name: '--workbench-active',
    role: {
      en: 'Selection (= --status-blue-soft)',
      zh: '列表/标签选中态（对齐 --status-blue-soft）',
    },
    hasSwatch: true,
  },
  {
    name: '--workbench-focus',
    role: {
      en: 'Focus rails (= product blue)',
      zh: '键盘焦点与高亮提示（产品与 --status-blue 一致）',
    },
    hasSwatch: true,
  },
  {
    name: '--workbench-radius-xs',
    role: { en: 'Inset chips and tight controls', zh: '内嵌芯片与紧凑控件' },
  },
  {
    name: '--workbench-radius-sm',
    role: { en: 'Small controls', zh: '小型控件' },
  },
  {
    name: '--workbench-radius',
    role: {
      en: 'Radius (= shared --ui-radius-control*)',
      zh: '圆角（复用全局 --ui-radius-*）'
    },
  },
  {
    name: '--workbench-radius-lg',
    role: {
      en: 'Large rounding (= --ui-radius-panel)',
      zh: '大圆角面板（对齐 --ui-radius-panel）',
    },
  },
]

function useIsChinese(): boolean {
  return useI18n().locale === 'zh-CN'
}

function TokenRow({
  token,
  resolved,
}: {
  token: TokenMeta
  resolved: string
}): ReactElement {
  const isZh = useIsChinese()
  const display = resolved.length ? resolved : '—'
  const swatchStyle = token.hasSwatch
    ? ({ '--library-token-swatch': `var(${token.name})` } as CSSProperties)
    : undefined

  return (
    <div data-library-token-row>
      {token.hasSwatch ? (
        <span
          data-library-token-swatch
          data-outline={token.lightSwatch ? 'true' : undefined}
          style={swatchStyle}
        />
      ) : null}
      <code>{token.name}</code>
      <span>{display}</span>
      <span>{isZh ? token.role.zh : token.role.en}</span>
    </div>
  )
}

function TokenMatrix({
  label,
  tokens,
  scope,
}: {
  label: string
  tokens: readonly TokenMeta[]
  scope: 'root' | 'workbench'
}): ReactElement {
  const isZh = useIsChinese()
  const [resolved, setResolved] = useState<Record<string, string>>({})
  const [workbenchHost, setWorkbenchHost] = useState<HTMLDivElement | null>(null)

  const namesKey = useMemo(() => tokens.map((t) => t.name).join('\0'), [tokens])

  const setWorkbenchHostRef = useCallback((node: HTMLDivElement | null) => {
    setWorkbenchHost(node)
  }, [])

  useLayoutEffect(() => {
    const target = scope === 'workbench' ? workbenchHost : document.documentElement
    if (!target) {
      return
    }
    setResolved(readCustomProperties(target, tokens.map((t) => t.name)))
  }, [scope, namesKey, tokens, workbenchHost])

  const header = (
    <Inline gap="sm" wrap="wrap">
      <Badge variant="secondary">{label}</Badge>
      <Badge variant="outline">
        {tokens.length}
        {isZh ? ' 个变量' : ' tokens'}
      </Badge>
    </Inline>
  )

  const list = (
    <div data-library-token-list>
      {tokens.map((token) => (
        <TokenRow key={token.name} token={token} resolved={resolved[token.name] ?? ''} />
      ))}
    </div>
  )

  if (scope === 'workbench') {
    return (
      <div data-library-token-group>
        <div
          ref={setWorkbenchHostRef}
          className={workbenchPageStyles.root}
          data-library-workbench-token-host
          style={{ height: 'auto', minHeight: 0 }}
        >
          <Stack gap="sm" style={{ padding: 'var(--ui-space-card-compact)' }}>
            {header}
            {list}
          </Stack>
        </div>
      </div>
    )
  }

  return (
    <div data-library-token-group>
      {header}
      {list}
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
        scope="root"
      />
    </div>
  )
}

function SurfaceTokenExamples(): ReactElement {
  const isZh = useIsChinese()

  return (
    <div data-library-token-sample>
      <TokenMatrix label={isZh ? '表面和状态' : 'Surface and status'} tokens={surfaceTokens} scope="root" />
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
            ? '与真实 Workbench 根节点相同类名，变量值由 getComputedStyle 从该作用域读取。'
            : 'Uses the real Workbench root class; values are read via getComputedStyle on that scope.'}
        </span>
      </div>
      <TokenMatrix
        label={isZh ? 'Workbench 视觉域' : 'Workbench visual domain'}
        tokens={workbenchTokens}
        scope="workbench"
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
      'Use for shared typography, spacing, radius and control density across UI and business components. The library table resolves values at runtime from :root.',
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
    usage:
      'Use semantic surface, border and status tokens before choosing raw color values. Listed values mirror the live theme on :root.',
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
      'Use only under the workbench root scope for IDE-like dense panes, trees, tabs and editor chrome. The preview host applies the same .root class so variables match the app.',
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
