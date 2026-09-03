import { type FormEvent, type ReactElement, useEffect, useState } from 'react'
import { CornersOutIcon } from '@phosphor-icons/react'
import type { BrowserViewportOptions } from '@velaros-ai/browser/core/contracts'
import { Button } from '@velaros-ai/ui/primitives/buttons/Button'
import { IconButton } from '@velaros-ai/ui/primitives/buttons/IconButton'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { Input } from '@velaros-ai/ui/primitives/forms/Input'
import { Popover, PopoverAnchor, PopoverContent } from '@velaros-ai/ui/primitives/overlays/Popover'

import { useI18n } from '@/i18n'

import type { BrowserPageStageController } from '../../../../hooks/chat/browser/useBrowserPageStage'

import { resolveBrowserViewportMode } from './browserViewportModes'
import {
  listBrowserViewportResolutionPresets,
  normalizeBrowserViewportResolution,
} from './browserViewportResolutions'

import styles from '../../../../styles/components/chat/browser/workspace/BrowserWorkspaceStage.module.css'

interface BrowserViewportResolutionButtonProps {
  controller: BrowserPageStageController
  menuItem?: boolean
}

export function BrowserViewportResolutionButton({
  controller,
  menuItem = false,
}: BrowserViewportResolutionButtonProps): ReactElement {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [widthDraft, setWidthDraft] = useState('1440')
  const [heightDraft, setHeightDraft] = useState('900')
  const viewport = controller.pageState.viewport
  const viewportHeight = viewport?.height
  const viewportWidth = viewport?.width
  const currentMode = controller.browserViewMode ?? resolveBrowserViewportMode(viewport)
  const resolutionPresets = listBrowserViewportResolutionPresets(currentMode)
  const resolutionModeActive = !!viewport

  useEffect(() => {
    if (!open || viewportHeight === undefined || viewportWidth === undefined) return
    setWidthDraft(String(viewportWidth))
    setHeightDraft(String(viewportHeight))
  }, [open, viewportHeight, viewportWidth])

  const applyViewport = (nextViewport: BrowserViewportOptions): void => {
    const normalized = normalizeBrowserViewportResolution({
      width: nextViewport.width,
      height: nextViewport.height,
      mobile: currentMode === 'mobile',
    })
    setWidthDraft(String(normalized.width))
    setHeightDraft(String(normalized.height))
    void controller.setBrowserViewMode(currentMode, normalized)
  }

  const handleCustomSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault()
    applyViewport({
      width: +widthDraft,
      height: +heightDraft,
    })
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverAnchor asChild>
        <IconButton
          variant="ghost"
          size="icon-sm"
          label={t('browser.viewportResolution')}
          className={styles.chromeActionButton}
          title={t('browser.viewportResolution')}
          aria-expanded={open}
          aria-haspopup="dialog"
          aria-pressed={resolutionModeActive}
          data-active={resolutionModeActive}
          role={menuItem ? 'menuitem' : undefined}
          disabled={!controller.browserContext || controller.isNavigating}
          onClick={() => setOpen((current) => !current)}
        >
          <CornersOutIcon className={styles.chromeIcon} />
        </IconButton>
      </PopoverAnchor>
      <PopoverContent
        className={styles.viewportResolutionMenu}
        role="dialog"
        aria-label={t('browser.viewportResolution')}
        side="bottom"
        align="end"
        sideOffset={8}
        widthStrategy="content"
      >
        <div className={styles.viewportResolutionHeader}>
          <Text className={styles.viewportResolutionTitle}>{t('browser.viewportResolution')}</Text>
          <Text className={styles.viewportResolutionDescription}>
            {t('browser.viewportResolutionDescription')}
          </Text>
        </div>
        <div className={styles.viewportResolutionPresets}>
          {resolutionPresets.map((preset) => {
            const selected =
              resolutionModeActive &&
              viewport?.width === preset.width &&
              viewport.height === preset.height
            return (
              <Button
                key={preset.id}
                variant="ghost"
                size="sm"
                className={styles.viewportResolutionPreset}
                title={`${t(preset.nameKey)} · ${preset.label}`}
                data-selected={selected}
                disabled={controller.isSettingViewport}
                onClick={() => applyViewport(preset)}
              >
                <span className={styles.viewportResolutionPresetContent}>
                  <Text className={styles.viewportResolutionPresetName}>{t(preset.nameKey)}</Text>
                  <Text className={styles.viewportResolutionPresetSize}>{preset.label}</Text>
                </span>
              </Button>
            )
          })}
        </div>
        <form className={styles.viewportResolutionCustom} onSubmit={handleCustomSubmit}>
          <label className={styles.viewportResolutionField}>
            <Text>{t('browser.viewportWidth')}</Text>
            <Input
              type="number"
              min={320}
              max={3840}
              step={1}
              value={widthDraft}
              disabled={controller.isSettingViewport}
              onChange={(event) => setWidthDraft(event.target.value)}
            />
          </label>
          <span className={styles.viewportResolutionTimes} aria-hidden="true">
            ×
          </span>
          <label className={styles.viewportResolutionField}>
            <Text>{t('browser.viewportHeight')}</Text>
            <Input
              type="number"
              min={240}
              max={2160}
              step={1}
              value={heightDraft}
              disabled={controller.isSettingViewport}
              onChange={(event) => setHeightDraft(event.target.value)}
            />
          </label>
          <Button
            type="submit"
            variant="default"
            size="sm"
            className={styles.viewportResolutionApply}
            disabled={controller.isSettingViewport || !widthDraft || !heightDraft}
          >
            {t('browser.applyViewport')}
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}
