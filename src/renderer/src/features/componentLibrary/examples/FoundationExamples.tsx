import type { ComponentLibraryEntry } from '@/features/componentLibrary/models/componentLibraryTypes'
import {
  VelarSailMarkPlayground,
  velarSailPlaygroundCode,
  velarSailRecommendations,
} from '@/features/componentLibrary/examples/FoundationBrandExamples'
import {
  BusinessSurfaceExamples,
  businessSurfaceRecommendations,
} from '@/features/componentLibrary/examples/FoundationBusinessSurfaceExamples'
import {
  ButtonAuxiliaryExamples,
  ButtonIconPlayground,
  buttonAndIconRecommendations,
  buttonIconPlaygroundCode,
} from '@/features/componentLibrary/examples/FoundationButtonExamples'
import { DataTableExamples, dataTableRecommendations } from '@/features/componentLibrary/examples/FoundationDataTableExamples'
import {
  BadgeExamples,
  BadgePanelPlayground,
  badgePanelPlaygroundCode,
  feedbackRecommendations,
  PanelExamples,
  SettingsLayoutExamples,
} from '@/features/componentLibrary/examples/FoundationFeedbackExamples'
import {
  ChoiceControlsPlayground,
  ChoiceGeneralComposerMenuSwitchPreview,
  choiceControlsPlaygroundCode,
  choiceRecommendations,
  fieldRecommendations,
  InputExtensionExamples,
} from '@/features/componentLibrary/examples/FoundationFormExamples'
import {
  LayoutPrimitiveExamples,
  layoutRecommendations,
  tabsRecommendations,
} from '@/features/componentLibrary/examples/FoundationLayoutExamples'
import { DisclosureExamples, disclosureRecommendations } from '@/features/componentLibrary/examples/FoundationOverlayExamples'

export const foundationComponentEntries: ComponentLibraryEntry[] = [
  {
    id: 'buttons',
    name: 'Button / IconButton',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: '@velaros/ui-foundation; @velaros/ui-velar (CopyButton, DeleteOutlineIconButton)',
    usage:
      'Button: text or icon+text actions in settings dialogs (MemoryEditDialog / MemoryDeleteDialog), destructive confirms, and TopBar secondary actions. IconButton: icon-only anchors in Memory / Skills section search popovers and SettingsSection titleAddon rows (ghost + icon-sm with panel module classes). CopyButton + DeleteOutlineIconButton: clipboard and destructive icon affordances (MemoryBatchActionDock).',
    avoid:
      'Do not use Button for icon-only targets; do not put visible copy inside IconButton. Keep dialog footers on size="sm" to match Velar settings density.',
    recommendations: buttonAndIconRecommendations,
    api: [
      {
        name: 'Button.variant',
        description: 'Visual emphasis for text or icon+text commands.',
        type: "'default' | 'outline' | 'secondary' | 'ghost' | 'destructive' | 'link'",
        defaultValue: "'default'",
        recommended: "'default' for primary, 'outline' for secondary",
      },
      {
        name: 'Button.size',
        description: 'Control height and density.',
        type: "'default' | 'sm' | 'lg' | 'icon' | 'icon-sm' | 'icon-lg'",
        defaultValue: "'default'",
        recommended: "'sm' in compact app surfaces",
      },
      {
        name: 'Button.type',
        description: 'HTML button type. Always set it in forms and toolbars.',
        type: "'button' | 'submit' | 'reset'",
        recommended: "'button'",
      },
      {
        name: 'IconButton.label',
        description: 'Accessible label mapped to aria-label and the default title.',
        type: 'string',
        recommended: 'Required',
      },
      {
        name: 'IconButton.size',
        description: 'Icon-only density preset.',
        type: "'icon' | 'icon-sm' | 'icon-lg'",
        defaultValue: "'icon'",
        recommended: "'icon-sm' in toolbars",
      },
      {
        name: 'IconButton.variant',
        description: 'Icon button visual treatment.',
        type: "ButtonProps['variant']",
        defaultValue: "'ghost'",
        recommended: "'ghost' by default, 'outline' when isolated",
      },
    ],
    examples: [
      { id: 'button-auxiliary', label: 'Copy + delete outline', node: <ButtonAuxiliaryExamples /> },
      {
        id: 'buttons-playground',
        label: 'Button / IconButton props',
        node: <ButtonIconPlayground />,
        code: buttonIconPlaygroundCode,
        interactive: true,
      },
    ],
  },
  {
    id: 'fields',
    name: 'Input / Select / Textarea / NumberInput / Picker',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: '@velaros/ui-foundation',
    usage:
      'Dense settings forms: MemoryEditDialog uses Select + Textarea with size="sm"; Memory/Skill panels use Input inside AnchoredPopover search surfaces. Model, system and memory overview rows reuse the same primitives—see Recommended usage for source index.',
    avoid: 'Keep IPC DTOs out of raw inputs; map to view models in hooks/settings before rendering.',
    recommendations: fieldRecommendations,
    examples: [{ id: 'input-extensions', label: 'Numeric / picker helpers', node: <InputExtensionExamples /> }],
  },
  {
    id: 'choice-controls',
    name: 'Switch / Checkbox / SegmentedControl',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: '@velaros/ui-foundation',
    usage:
      'Switch rows mirror PermissionToggleCard; SegmentedControl mirrors TeamModelMatrixCard strategy headers; Checkbox mirrors ToolCatalogPanel tool rows. Those product components are reference compositions—follow this section instead of duplicating them as catalog leaves.',
    avoid: 'Do not replace SegmentedControl with Tabs for app-level navigation; reserve Tabs for shells such as SettingsPage.',
    recommendations: choiceRecommendations,
    examples: [
      {
        id: 'choice-controls-playground',
        label: 'Switch / Checkbox / SegmentedControl props',
        node: <ChoiceControlsPlayground />,
        code: choiceControlsPlaygroundCode,
        interactive: true,
      },
      {
        id: 'composer-neutral-switch',
        label: 'Neutral switch inside composer menu',
        node: <ChoiceGeneralComposerMenuSwitchPreview />,
      },
    ],
  },
  {
    id: 'feedback',
    name: 'Badge / Panel / ActionCard / Settings',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: '@velaros/ui-foundation; @velaros/ui-velar (ActionCard, Settings primitives)',
    usage:
      'ActionCard follows MemorySaveCard in chat; Badge/Panel/Settings primitives compose settings sections such as ModelSettingsSection cards.',
    avoid:
      'Keep ActionCard copy to a single detail line; push tables or long prose into SettingsCard / Panel instead.',
    recommendations: feedbackRecommendations,
    api: [
      {
        name: 'ActionCard.title',
        description: 'Primary one-line label shown beside the leading icon.',
        type: 'ReactNode',
      },
      {
        name: 'ActionCard.description',
        description: 'Single compact detail line; pass already-formatted workspace paths.',
        type: 'ReactNode',
      },
      {
        name: 'ActionCard.actions',
        description: 'Right-side action slot, usually composed with ActionCardIconButton.',
        type: 'ReactNode',
      },
      {
        name: 'ActionCardIconButton.label',
        description: 'Accessible action label used for tooltip/title and aria-label.',
        type: 'string',
      },
    ],
    examples: [
      {
        id: 'feedback-playground',
        label: 'Badge / Panel props',
        node: <BadgePanelPlayground />,
        code: badgePanelPlaygroundCode,
        interactive: true,
      },
      { id: 'badges', label: 'Badges', node: <BadgeExamples /> },
      { id: 'panels', label: 'Panels', node: <PanelExamples /> },
      { id: 'settings-layout', label: 'Settings layout', node: <SettingsLayoutExamples /> },
    ],
  },
  {
    id: 'velar-sail-mark',
    name: 'VelarSailMark',
    layer: 'UI',
    status: 'ready',
    domain: 'Brand',
    source: 'components/brand',
    usage:
      'Product sail mark: StartupIntro in RootRuntime wraps default props inside appStartupSailScene; SidebarHeader uses tiny+steady inside the ghost brand Button when collapsed; EmptyState stacks small+steady above WorkspaceSessionControl.',
    avoid:
      'Do not stack multiple marks in one dense toolbar row; reserve tiny for rail chrome and large for hero moments only.',
    recommendations: velarSailRecommendations,
    api: [
      {
        name: 'size',
        description: 'Layout preset controlling artboard bounds and stroke scale.',
        type: "'tiny' | 'small' | 'large'",
        defaultValue: "'large'",
        recommended: "'tiny' in collapsed chrome, 'small' in empty states",
      },
      {
        name: 'motion',
        description: 'Animation personality when animated is true.',
        type: "'intro' | 'steady' | 'still'",
        defaultValue: "'intro'",
        recommended: "'steady' for recurring UI chrome",
      },
      {
        name: 'animated',
        description: 'Toggles CSS/SVG motion; false pins the mark to the still frame.',
        type: 'boolean',
        defaultValue: 'true',
      },
      {
        name: 'decorative',
        description: 'When true, hides the mark from assistive tech via aria-hidden.',
        type: 'boolean',
        defaultValue: 'true',
        recommended: 'false only when the mark is the primary communicated brand',
      },
    ],
    examples: [
      {
        id: 'velar-sail-mark-playground',
        label: 'Configurable preview',
        node: <VelarSailMarkPlayground />,
        code: velarSailPlaygroundCode,
        interactive: true,
      },
    ],
  },
  {
    id: 'data-table',
    name: 'DataTable / BusinessDataTable',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: '@velaros/ui-foundation/layout/DataTable; @velaros/ui-velar/layout/BusinessDataTable',
    usage:
      'DataTable: framed striped grid and pagination for generic dense lists. BusinessDataTable defaults to borderless for settings-style inventories; skill and memory settings extend that primitive—see Recommended usage.',
    avoid:
      'Avoid for free-form chat transcripts; use List or custom cards. Radix has no table primitive—keep semantics on native <table>.',
    recommendations: dataTableRecommendations,
    examples: [{ id: 'data-table', label: 'Table + pagination', node: <DataTableExamples /> }],
  },
  {
    id: 'business-surfaces',
    name: 'BusinessSurface',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: '@velaros/ui-velar/layout/BusinessSurface',
    usage:
      'Borderless tonal blocks for dialog bodies and inspect panels: MemoryRecordDetail sections, SkillEditorDialog editors. Prefer over ad-hoc bordered boxes inside SettingsPanelDialog.',
    avoid: 'Do not replace Panel chrome in generic layouts; reserve BusinessSurface for Velar business/read-only blocks.',
    recommendations: businessSurfaceRecommendations,
    examples: [{ id: 'business-surface-variants', label: 'Variants', node: <BusinessSurfaceExamples /> }],
  },
  {
    id: 'layout-primitives',
    name: 'Stack / Inline / Flex / Grid / Space / Row·Col / Card / ListGroup / Typography / Descriptions / Divider / Tag / Empty / Center / List / ScrollArea / CollapsibleNav / AppShell',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: '@velaros/ui-foundation; @velaros/ui-velar (AppShell, CollapsibleNav)',
    usage:
      'Use layout primitives to compose dense surfaces before adding feature-specific CSS. Stack & Inline remain the default vertical/horizontal stacks; Flex adds an antd-style flex primitive; Grid / Row·Col cover grids; Space adds gap + optional split; Card & ListGroup group chrome; Title / Paragraph / Text replace ad-hoc headings and copy; DescriptionList + DescriptionItem mirror antd Descriptions; Divider covers section breaks (with optional label); Tag is softer than Badge for metadata; Empty + Center standardize blank states. AppShell matches App.tsx. Separator stays the Radix divider for menus/forms.',
    avoid:
      'Avoid one-off spacing wrappers when Stack, Inline, List or ScrollArea already express the structure.',
    recommendations: layoutRecommendations,
    examples: [{ id: 'layout-primitives', label: 'Layout primitives', node: <LayoutPrimitiveExamples /> }],
  },
  {
    id: 'disclosure-surfaces',
    name: 'Disclosure / ToolDisclosureCard / CollapsibleBlockFrame / CompactToolRow',
    layer: 'UI',
    status: 'ready',
    domain: 'Debug / Tool output',
    source:
      '@velaros/ui-foundation/layout/Disclosure, CollapsibleBlockFrame; @velaros/ui-velar (ToolDisclosureCard, CompactToolRow)',
    usage:
      'Disclosure: grouped settings or catalog sections (ToolCatalogPanel). ToolDisclosureCard: chat tool headers with expandable detail (ToolCallBlock). CollapsibleBlockFrame: widget / code-heavy tool bodies with optional header actions (WidgetToolRender). CompactToolRow: single-line tool summary rows inside cards or compact lists.',
    avoid:
      'Do not hand-roll `<details>` chrome in debug renderers when these primitives exist; avoid duplicating status dots outside ToolDisclosureCard.',
    recommendations: disclosureRecommendations,
    examples: [{ id: 'disclosure-surfaces', label: 'Disclosure surfaces', node: <DisclosureExamples /> }],
  },
  {
    id: 'tabs',
    name: 'Tabs',
    layer: 'UI',
    status: 'ready',
    domain: 'Main window',
    source: '@velaros/ui-foundation/layout/Tabs',
    usage:
      'Velar uses Radix Tabs for the settings shell (see SettingsPage + SettingsTabsFrame): title row, TabsList triggers, and TabsContent per domain section.',
    avoid: 'Do not reuse this shell for chat-level navigation; keep chat navigation in shell/top bar patterns.',
    recommendations: tabsRecommendations,
    examples: [],
  },
]
