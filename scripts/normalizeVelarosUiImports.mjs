#!/usr/bin/env node
/**
 * Normalizes renderer imports from @velaros/ui:
 * 1. Merges duplicate import lines from the same package
 * 2. Rewrites root barrel `@velaros/ui` to subpath imports (tree-shaking friendly)
 */
import fs from 'node:fs'
import path from 'node:path'

const repoRoot = path.resolve(import.meta.dirname, '..')
const targetRoots = [path.join(repoRoot, 'src/renderer/src')]

/** @type {Record<string, string>} */
const SYMBOL_TO_SUBPATH = {
  Button: '@velaros/ui/primitives/buttons/Button',
  IconButton: '@velaros/ui/primitives/buttons/IconButton',
  Alert: '@velaros/ui/primitives/display/Alert',
  Badge: '@velaros/ui/primitives/display/Badge',
  Empty: '@velaros/ui/primitives/display/Empty',
  FileTypeIcon: '@velaros/ui/primitives/display/FileTypeIcon',
  Label: '@velaros/ui/primitives/display/Label',
  Link: '@velaros/ui/primitives/display/Link',
  Paragraph: '@velaros/ui/primitives/display/Paragraph',
  Progress: '@velaros/ui/primitives/display/Progress',
  Result: '@velaros/ui/primitives/display/Result',
  Skeleton: '@velaros/ui/primitives/display/Skeleton',
  Spin: '@velaros/ui/primitives/display/Spin',
  Tag: '@velaros/ui/primitives/display/Tag',
  Text: '@velaros/ui/primitives/display/Text',
  Title: '@velaros/ui/primitives/display/Title',
  Checkbox: '@velaros/ui/primitives/forms/Checkbox',
  Input: '@velaros/ui/primitives/forms/Input',
  NumberInput: '@velaros/ui/primitives/forms/NumberInput',
  Picker: '@velaros/ui/primitives/forms/Picker',
  Radio: '@velaros/ui/primitives/forms/RadioGroup',
  RadioGroup: '@velaros/ui/primitives/forms/RadioGroup',
  SegmentedControl: '@velaros/ui/primitives/forms/SegmentedControl',
  Select: '@velaros/ui/primitives/forms/Select',
  SelectProps: '@velaros/ui/primitives/forms/Select',
  Switch: '@velaros/ui/primitives/forms/Switch',
  Textarea: '@velaros/ui/primitives/forms/Textarea',
  Breadcrumb: '@velaros/ui/primitives/layout/Breadcrumb',
  Card: '@velaros/ui/primitives/layout/Card',
  Center: '@velaros/ui/primitives/layout/Center',
  CollapsibleBlockFrame: '@velaros/ui/primitives/layout/CollapsibleBlockFrame',
  DataTable: '@velaros/ui/primitives/layout/DataTable',
  DescriptionList: '@velaros/ui/primitives/layout/DescriptionList',
  Disclosure: '@velaros/ui/primitives/layout/Disclosure',
  Divider: '@velaros/ui/primitives/layout/Divider',
  Flex: '@velaros/ui/primitives/layout/Flex',
  Grid: '@velaros/ui/primitives/layout/Grid',
  HoverRevealRow: '@velaros/ui/primitives/layout/HoverRevealRow',
  Inline: '@velaros/ui/primitives/layout/Inline',
  List: '@velaros/ui/primitives/layout/List',
  ListGroup: '@velaros/ui/primitives/layout/ListGroup',
  ListGroupItem: '@velaros/ui/primitives/layout/ListGroup',
  Panel: '@velaros/ui/primitives/layout/Panel',
  RowCol: '@velaros/ui/primitives/layout/RowCol',
  Row: '@velaros/ui/primitives/layout/RowCol',
  Col: '@velaros/ui/primitives/layout/RowCol',
  DescriptionItem: '@velaros/ui/primitives/layout/DescriptionList',
  ScrollArea: '@velaros/ui/primitives/layout/ScrollArea',
  Separator: '@velaros/ui/primitives/layout/Separator',
  Space: '@velaros/ui/primitives/layout/Space',
  Stack: '@velaros/ui/primitives/layout/Stack',
  Steps: '@velaros/ui/primitives/layout/Steps',
  Tabs: '@velaros/ui/primitives/layout/Tabs',
  TabsList: '@velaros/ui/primitives/layout/Tabs',
  TabsTrigger: '@velaros/ui/primitives/layout/Tabs',
  TabsContent: '@velaros/ui/primitives/layout/Tabs',
  AnchoredPopover: '@velaros/ui/primitives/overlays/AnchoredPopover',
  CascadingMenu: '@velaros/ui/primitives/overlays/CascadingMenu',
  CascadingMenuProps: '@velaros/ui/primitives/overlays/CascadingMenu',
  CascadingMenuRenderProps: '@velaros/ui/primitives/overlays/CascadingMenu',
  Dialog: '@velaros/ui/primitives/overlays/Dialog',
  DialogClose: '@velaros/ui/primitives/overlays/Dialog',
  DialogContent: '@velaros/ui/primitives/overlays/Dialog',
  DialogHeader: '@velaros/ui/primitives/overlays/Dialog',
  DialogOverlay: '@velaros/ui/primitives/overlays/Dialog',
  DialogPortal: '@velaros/ui/primitives/overlays/Dialog',
  DialogTitle: '@velaros/ui/primitives/overlays/Dialog',
  DialogFooter: '@velaros/ui/primitives/overlays/Dialog',
  DialogDescription: '@velaros/ui/primitives/overlays/Dialog',
  DialogTrigger: '@velaros/ui/primitives/overlays/Dialog',
  ImagePreviewDialog: '@velaros/ui/primitives/overlays/ImagePreviewDialog',
  ImagePreviewDialogMessages: '@velaros/ui/primitives/overlays/ImagePreviewDialog',
  Popover: '@velaros/ui/primitives/overlays/Popover',
  PopoverAnchor: '@velaros/ui/primitives/overlays/Popover',
  PopoverContent: '@velaros/ui/primitives/overlays/Popover',
  SettingsPanelDialog: '@velaros/ui/primitives/overlays/SettingsPanelDialog',
  Tooltip: '@velaros/ui/primitives/overlays/Tooltip',
  BubbleTooltip: '@velaros/ui/primitives/overlays/Tooltip',
  TooltipContent: '@velaros/ui/primitives/overlays/Tooltip',
  TooltipProvider: '@velaros/ui/primitives/overlays/Tooltip',
  TooltipTrigger: '@velaros/ui/primitives/overlays/Tooltip',
  CopyButton: '@velaros/ui/product/buttons/CopyButton',
  DeleteOutlineIconButton: '@velaros/ui/product/buttons/DeleteOutlineIconButton',
  ActionCard: '@velaros/ui/product/layout/ActionCard',
  ActionCardCode: '@velaros/ui/product/layout/ActionCard',
  ActionCardText: '@velaros/ui/product/layout/ActionCard',
  ActionCardIconButton: '@velaros/ui/product/layout/ActionCard',
  ActionCardProps: '@velaros/ui/product/layout/ActionCard',
  ActionCardIconButtonProps: '@velaros/ui/product/layout/ActionCard',
  AppShell: '@velaros/ui/product/layout/AppShell',
  BusinessDataTable: '@velaros/ui/product/layout/BusinessDataTable',
  BusinessSurface: '@velaros/ui/product/layout/BusinessSurface',
  CollapsibleNav: '@velaros/ui/product/layout/CollapsibleNav',
  SettingsCard: '@velaros/ui/product/layout/Settings',
  SettingsRow: '@velaros/ui/product/layout/Settings',
  SettingsSection: '@velaros/ui/product/layout/Settings',
  CompactToolRow: '@velaros/ui/product/layout/CompactToolRow',
  ToolDisclosureCard: '@velaros/ui/product/layout/ToolDisclosureCard',
  cn: '@velaros/ui/lib/cn',
  getFilePresentationKind: '@velaros/ui/utils/filePresentation',
  getFilePresentationColor: '@velaros/ui/utils/filePresentation',
  ButtonProps: '@velaros/ui/primitives/buttons/Button',
  IconButtonProps: '@velaros/ui/primitives/buttons/IconButton',
  BadgeProps: '@velaros/ui/primitives/display/Badge',
  SelectOption: '@velaros/ui/primitives/forms/Select',
  DataTableColumn: '@velaros/ui/primitives/layout/DataTable',
  DataTablePaginationConfig: '@velaros/ui/primitives/layout/DataTable',
  DataTableRowSelection: '@velaros/ui/primitives/layout/DataTable',
  DataTableSelectionHeaderApi: '@velaros/ui/primitives/layout/DataTable',
  DataTableSortOrder: '@velaros/ui/primitives/layout/DataTable',
  DataTableSortState: '@velaros/ui/primitives/layout/DataTable',
  DataTableProps: '@velaros/ui/primitives/layout/DataTable',
}

const IMPORT_RE =
  /^import\s+(?:type\s+\{([^}]+)\}|(?:type\s+)?\{([^}]+)\})\s+from\s+['"]@velaros\/ui(?:['"]|\/[^'"]+['"])\s*;?\s*$/gm

/** @param {string} spec */
function parseNamedImports(spec) {
  /** @type {Array<{name: string, alias?: string, isType: boolean}>} */
  const items = []
  for (const part of spec.split(',')) {
    const trimmed = part.trim()
    if (!trimmed) continue
    const typePrefix = trimmed.startsWith('type ')
    const body = typePrefix ? trimmed.slice(5).trim() : trimmed
    const [name, alias] = body.split(/\s+as\s+/).map((s) => s.trim())
    items.push({ name, alias, isType: typePrefix })
  }
  return items
}

/** @param {string} source */
function normalizeFile(source) {
  /** @type {Map<string, Array<{name: string, alias?: string, isType: boolean}>>} */
  const byPath = new Map()

  let changed = false
  const withoutUiImports = source.replace(IMPORT_RE, (_, typeOnlySpec, mixedSpec) => {
    changed = true
    const spec = typeOnlySpec ?? mixedSpec
    const allType = Boolean(typeOnlySpec)
    const items = parseNamedImports(spec).map((item) =>
      allType && !item.isType ? { ...item, isType: true } : item
    )
    for (const item of items) {
      const subpath = SYMBOL_TO_SUBPATH[item.name]
      if (!subpath) {
        console.warn(`Unknown symbol ${item.name} — keeping root barrel`)
        const root = '@velaros/ui'
        const list = byPath.get(root) ?? []
        list.push(item)
        byPath.set(root, list)
        continue
      }
      const list = byPath.get(subpath) ?? []
      list.push(item)
      byPath.set(subpath, list)
    }
    return ''
  })

  if (!changed || byPath.size === 0) return source

  /** @param {string} subpath @param {Array<{name: string, alias?: string, isType: boolean}>} items */
  function formatImport(subpath, items) {
    const typeItems = items.filter((i) => i.isType)
    const valueItems = items.filter((i) => !i.isType)
    const lines = []
    const render = (list, isType) => {
      if (list.length === 0) return
      const inner = list
        .map((i) => (i.alias ? `${isType ? 'type ' : ''}${i.name} as ${i.alias}` : `${isType ? 'type ' : ''}${i.name}`))
        .join(', ')
      lines.push(`import { ${inner} } from '${subpath}'`)
    }
    render(typeItems, true)
    render(valueItems, false)
    return lines.join('\n')
  }

  const newImports = [...byPath.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([subpath, items]) => formatImport(subpath, items).split('\n'))
    .filter(Boolean)
    .join('\n')

  const cleaned = withoutUiImports.replace(/\n{3,}/g, '\n\n')
  const firstImport = cleaned.search(/^import\s/m)
  if (firstImport === -1) return `${newImports}\n\n${cleaned.trim()}\n`

  const before = cleaned.slice(0, firstImport).trimEnd()
  const after = cleaned.slice(firstImport)
  return `${before}${before ? '\n' : ''}${newImports}\n${after}`
}

/** @param {string} dir */
function walk(dir) {
  let count = 0
  for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, ent.name)
    if (ent.isDirectory()) count += walk(p)
    else if (/\.tsx?$/.test(ent.name)) {
      const raw = fs.readFileSync(p, 'utf8')
      const next = normalizeFile(raw)
      if (next !== raw) {
        fs.writeFileSync(p, next)
        count++
        console.log('normalized', path.relative(repoRoot, p))
      }
    }
  }
  return count
}

let total = 0
for (const root of targetRoots) {
  if (fs.existsSync(root)) total += walk(root)
}
console.log(`Done. Updated ${total} files.`)
