import { memo, type ReactElement, useMemo, useState } from 'react'
import { CaretDownIcon, CaretRightIcon } from '@phosphor-icons/react'

import { isEmpty,toNullable } from '@velaros/core'
import type { ChatProviderId } from '@velaros/core/types'
import { Button } from '@velaros/ui/primitives/buttons/Button'
import { Text } from '@velaros/ui/primitives/display/Text'
import {
  BusinessCascadingMenu,
  BusinessCascadingMenuItem,
  BusinessCascadingSubmenuSection,
} from '@velaros/ui/product/menus/BusinessCascadingMenu'

import type { ModelSelectOption, ProviderModelSelectOption } from '@utils/model/modelOptions.utils'

export interface ProviderModelSelectionControlProps {
  label: string
  provider: ChatProviderId
  model: string
  providers: ProviderModelSelectOption[]
  disabled?: boolean
  className?: string
  onChange: (provider: ChatProviderId, model: string) => void
}

function getSelectedModelLabel(
  providerOption: Nullable<ProviderModelSelectOption>,
  model: string
): string {
  const selectedModel = providerOption?.models.find((option) => option.value === model)
  return selectedModel?.label ?? model
}

function ProviderModelSelectionControlImpl({
  label,
  provider,
  model,
  providers,
  disabled = false,
  className,
  onChange,
}: ProviderModelSelectionControlProps): ReactElement {
  const SubmenuDisclosureIcon = CaretRightIcon
  const [open, setOpen] = useState(false)
  const [activeProvider, setActiveProvider] = useState<Nullable<string>>(provider)
  const selectedProvider = useMemo(
    () => toNullable(providers.find((option) => option.value === provider)),
    [provider, providers]
  )
  const selectedModelLabel = getSelectedModelLabel(selectedProvider, model)
  const fallbackActiveProvider = toNullable(selectedProvider?.value ?? providers[0]?.value)
  const effectiveActiveProvider = providers.some((option) => option.value === activeProvider)
    ? activeProvider
    : fallbackActiveProvider
  const activeProviderOption = toNullable(
    providers.find((option) => option.value === effectiveActiveProvider)
  )
  const isDisabled = disabled || isEmpty(providers)

  return (
    <BusinessCascadingMenu
      open={open}
      onOpenChange={setOpen}
      activeSubmenuId={effectiveActiveProvider}
      onActiveSubmenuChange={setActiveProvider}
      onCloseSubmenus={() => setActiveProvider(toNullable(selectedProvider?.value))}
      side="top"
      align="start"
      sideOffset={8}
      widthStrategy="content"
      anchor={({ getAnchorProps }) => (
        <Button
          variant="ghost"
          size="sm"
          {...getAnchorProps<HTMLButtonElement>({
            disabled: isDisabled,
          })}
          disabled={isDisabled}
          className={className}
          title={selectedProvider ? `${selectedProvider.label} / ${selectedModelLabel}` : label}
        >
          <Text tone="strong" truncate>
            {selectedProvider?.label ?? label}
          </Text>
          {selectedProvider && (
            <Text tone="caption" truncate>
              {selectedModelLabel}
            </Text>
          )}
          <CaretDownIcon size={12} />
        </Button>
      )}
    >
      {(menu) => (
        <>
          <div {...menu.getPrimaryPanelProps({ role: 'menu' })}>
            {providers.map((option) => {
              const selected = option.value === provider
              return (
                <BusinessCascadingMenuItem
                  key={option.value}
                  menu={menu}
                  submenuId={option.value}
                  selected={selected}
                  label={option.label}
                  role="menuitem"
                  trailing={<SubmenuDisclosureIcon size={12} className={menu.classes.disclosure} />}
                  title={option.description || option.label}
                />
              )
            })}
          </div>

          {activeProviderOption && (
            <BusinessCascadingSubmenuSection menu={menu}>
              {activeProviderOption.models.map((option: ModelSelectOption) => {
                const selected = activeProviderOption.value === provider && option.value === model

                return (
                  <BusinessCascadingMenuItem
                    key={option.value}
                    menu={menu}
                    selected={selected}
                    disabled={option.disabled}
                    title={option.description || option.label}
                    trailing={option.meta ? <Text tone="caption">{option.meta}</Text> : undefined}
                    onClick={() => {
                      onChange(activeProviderOption.value, option.value)
                      menu.close()
                    }}
                  >
                    <Text className={menu.classes.itemLabel}>{option.label}</Text>
                  </BusinessCascadingMenuItem>
                )
              })}
            </BusinessCascadingSubmenuSection>
          )}
        </>
      )}
    </BusinessCascadingMenu>
  )
}

export const ProviderModelSelectionControl = memo(ProviderModelSelectionControlImpl)
ProviderModelSelectionControl.displayName = 'ProviderModelSelectionControl'
