import type { CSSProperties, ReactElement } from 'react'
import { Badge, Inline, Stack } from '@/components/ui'
import type { ComponentLibraryEntry } from './componentLibraryTypes'

interface TokenSpec {
  name: string
  value: string
  role: string
  swatch?: string
}

const uiScaleTokens: TokenSpec[] = [
  { name: '--ui-font-title-lg', value: '22px', role: 'Page and panel titles' },
  { name: '--ui-font-body-md', value: '14px', role: 'Dense panel emphasis' },
  { name: '--ui-font-body', value: '13px', role: 'Default app copy' },
  { name: '--ui-font-caption', value: '11px', role: 'Metadata and quiet labels' },
  { name: '--ui-line-xs', value: '1.35', role: 'Very compact metadata' },
  { name: '--ui-line-tight', value: '1.2', role: 'Single-line transient feedback' },
  { name: '--ui-control-height-sm', value: '36px', role: 'Default compact controls' },
  { name: '--ui-radius-control', value: '8px', role: 'Buttons, fields and panels' },
  { name: '--ui-space-page', value: '16px', role: 'Main window page padding' },
]

const surfaceTokens: TokenSpec[] = [
  { name: '--background', value: '#ffffff', role: 'Main app base', swatch: 'var(--background)' },
  {
    name: '--background-panel',
    value: '#f7f7f8',
    role: 'Quiet panel surfaces',
    swatch: 'var(--background-panel)',
  },
  {
    name: '--border',
    value: 'rgba(15,15,15,.09)',
    role: 'Default separators',
    swatch: 'var(--border)',
  },
  {
    name: '--status-blue',
    value: '#2563eb',
    role: 'Active or running',
    swatch: 'var(--status-blue)',
  },
  { name: '--status-green', value: '#15803d', role: 'Success', swatch: 'var(--status-green)' },
  {
    name: '--status-red',
    value: '#dc2626',
    role: 'Destructive or failed',
    swatch: 'var(--status-red)',
  },
]

const workbenchTokens: TokenSpec[] = [
  { name: '--workbench-bg', value: '#f4f5f7', role: 'Editor app background', swatch: '#f4f5f7' },
  {
    name: '--workbench-surface',
    value: '#ffffff',
    role: 'File panes and editor cards',
    swatch: '#ffffff',
  },
  { name: '--workbench-toolbar', value: '#f5f6f8', role: 'Dense toolbars', swatch: '#f5f6f8' },
  { name: '--workbench-border', value: '#dfe3eb', role: 'IDE separators', swatch: '#dfe3eb' },
  {
    name: '--workbench-active',
    value: '#dfe8ff',
    role: 'Selected files and tabs',
    swatch: '#dfe8ff',
  },
  {
    name: '--workbench-focus',
    value: '#6a9cff',
    role: 'Keyboard focus and active line',
    swatch: '#6a9cff',
  },
]

function TokenRow({ token }: { token: TokenSpec }): ReactElement {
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
      <span>{token.role}</span>
    </div>
  )
}

function TokenMatrix({ label, tokens }: { label: string; tokens: TokenSpec[] }): ReactElement {
  return (
    <div data-library-token-group>
      <Inline gap="sm" wrap="wrap">
        <Badge variant="secondary">{label}</Badge>
        <Badge variant="outline">{tokens.length} tokens</Badge>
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
  return (
    <div data-library-token-sample>
      <TokenMatrix label="Type, density and radius" tokens={uiScaleTokens} />
    </div>
  )
}

function SurfaceTokenExamples(): ReactElement {
  return (
    <div data-library-token-sample>
      <TokenMatrix label="Surface and status" tokens={surfaceTokens} />
    </div>
  )
}

function WorkbenchTokenExamples(): ReactElement {
  return (
    <div data-library-token-sample data-domain="workbench">
      <div data-library-token-scope>
        <Badge variant="secondary">Scoped</Badge>
        <span>Defined on the Workbench root and consumed only inside editor-domain surfaces.</span>
      </div>
      <TokenMatrix label="Workbench visual domain" tokens={workbenchTokens} />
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
