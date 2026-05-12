import { useState, type ReactElement } from 'react'
import { CaretRightIcon, DotsThreeIcon } from '@phosphor-icons/react'
import {
  AnchoredPopover,
  Button,
  CascadingMenu,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
  ImagePreviewDialog,
  Inline,
  Panel,
  Popover,
  PopoverAnchor,
  PopoverContent,
  SettingsPanelDialog,
  Stack,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui'
import type { ComponentLibraryEntry } from '@/features/componentLibrary/models/componentLibraryTypes'

const PreviewImageSrc =
  'data:image/svg+xml;utf8,<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200"><rect width="320" height="200" rx="18" fill="%23f6f8fb"/><rect x="28" y="28" width="264" height="144" rx="12" fill="%23ffffff" stroke="%23dfe5ef"/><circle cx="76" cy="82" r="22" fill="%231677ff" opacity="0.18"/><path d="M56 142l58-50 42 36 28-24 80 38H56z" fill="%231677ff" opacity="0.22"/><text x="56" y="62" font-family="Arial" font-size="16" fill="%231f2937">Image Preview</text></svg>'

function DialogExample(): ReactElement {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" size="sm" variant="outline">
          打开对话框
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>保存设置？</DialogTitle>
          <DialogDescription>对话框用于明确的阻塞式确认或编辑流程。</DialogDescription>
        </DialogHeader>
        <DialogFooter>
          <Button type="button" size="sm" variant="outline">
            取消
          </Button>
          <Button type="button" size="sm">
            保存
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function PopoverExample(): ReactElement {
  const [open, setOpen] = useState(false)

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <Button type="button" size="sm" variant="outline" onClick={() => setOpen(!open)}>
          打开 Popover
        </Button>
      </PopoverAnchor>
      <PopoverContent widthStrategy="adaptive">
        <Stack gap="xs">
          <strong>工作区</strong>
          <span>适合非阻塞的紧凑浮层。</span>
        </Stack>
      </PopoverContent>
    </Popover>
  )
}

function TooltipExample(): ReactElement {
  return (
    <TooltipProvider>
      <Tooltip>
        <TooltipTrigger asChild>
          <Button type="button" size="sm" variant="ghost">
            悬停提示
          </Button>
        </TooltipTrigger>
        <TooltipContent>解释图标或短操作，不承载复杂内容。</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}

function CascadingMenuExample(): ReactElement {
  const [open, setOpen] = useState(false)
  const [submenuId, setSubmenuId] = useState<string | null>(null)

  return (
    <CascadingMenu
      open={open}
      onOpenChange={setOpen}
      activeSubmenuId={submenuId}
      onActiveSubmenuChange={setSubmenuId}
      anchor={({ getAnchorProps }) => (
        <Button
          {...getAnchorProps<HTMLButtonElement>()}
          type="button"
          size="sm"
          variant="outline"
        >
          <DotsThreeIcon size={16} weight="bold" />
          更多
        </Button>
      )}
    >
      {(menu) => (
        <>
          <div {...menu.getPrimaryPanelProps()}>
            <button
              type="button"
              {...menu.getSubmenuTriggerProps<HTMLButtonElement>('workspace', {
                className: menu.classes.item,
              })}
            >
              <span className={menu.classes.itemLabel}>工作区</span>
              <CaretRightIcon size={12} className={menu.classes.disclosure} />
            </button>
            <button
              type="button"
              {...menu.getLeafItemProps<HTMLButtonElement>({
                className: menu.classes.item,
              })}
            >
              <span className={menu.classes.itemLabel}>刷新</span>
            </button>
          </div>
          {submenuId === 'workspace' && (
            <div {...menu.getSubmenuPanelProps()}>
              <button type="button" className={menu.classes.item}>
                <span className={menu.classes.itemLabel}>VelarOS-Desktop</span>
              </button>
            </div>
          )}
        </>
      )}
    </CascadingMenu>
  )
}

function AnchoredPopoverExample(): ReactElement {
  const [open, setOpen] = useState(false)

  return (
    <AnchoredPopover
      open={open}
      onOpenChange={setOpen}
      widthStrategy="anchor"
      anchor={({ getAnchorProps }) => (
        <Button {...getAnchorProps<HTMLButtonElement>()} type="button" size="sm" variant="outline">
          锚点浮层
        </Button>
      )}
    >
      <Panel variant="inset">和触发器保持定位关系的浮层内容。</Panel>
    </AnchoredPopover>
  )
}

function ImagePreviewExample(): ReactElement {
  const [openIndex, setOpenIndex] = useState<number | null>(null)

  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpenIndex(0)}>
        图片预览
      </Button>
      <ImagePreviewDialog
        openIndex={openIndex}
        onOpenIndexChange={setOpenIndex}
        items={[
          {
            id: 'preview',
            src: PreviewImageSrc,
            alt: 'Image preview fixture',
            title: 'Image preview fixture',
            description: '支持缩放、拖拽和左右切换。',
          },
        ]}
      />
    </>
  )
}

function SettingsPanelDialogExample(): ReactElement {
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}>
        设置向对话框
      </Button>
      <SettingsPanelDialog
        open={open}
        onOpenChange={setOpen}
        title="编辑记忆"
        description='MemoryEditDialog / MemoryInspectDialog 使用 chroming="soft" 与 footer 操作区。'
        chroming="soft"
        size="md"
        footer={
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button type="button" size="sm" onClick={() => setOpen(false)}>
              保存
            </Button>
          </>
        }
      >
        <Panel variant="inset">表单主体占位：Select、Input、Textarea 等。</Panel>
      </SettingsPanelDialog>
    </>
  )
}

function OverlayExample(): ReactElement {
  return (
    <Inline gap="sm" wrap="wrap">
      <DialogExample />
      <PopoverExample />
      <TooltipExample />
      <CascadingMenuExample />
      <AnchoredPopoverExample />
      <ImagePreviewExample />
      <SettingsPanelDialogExample />
    </Inline>
  )
}

export const overlayComponentEntries: ComponentLibraryEntry[] = [
  {
    id: 'overlays',
    name: 'Dialog / SettingsPanelDialog / Popover / Tooltip / CascadingMenu / ImagePreviewDialog',
    layer: 'UI',
    status: 'ready',
    domain: 'Overlay',
    source: 'components/ui/overlays',
    usage:
      'Use Dialog for generic blocking flows; SettingsPanelDialog for Velar settings-style panels (soft chroming, footer band). Popover/AnchoredPopover for contextual surfaces; Tooltip for hover hints; CascadingMenu for nested menus; ImagePreviewDialog for attachment review.',
    avoid:
      'Do not use overlays as page layout. Keep menus compact and avoid hidden side effects in examples.',
    examples: [
      {
        id: 'overlay-fixture',
        label: 'Fixture: overlay controls',
        node: <OverlayExample />,
      },
    ],
  },
]
