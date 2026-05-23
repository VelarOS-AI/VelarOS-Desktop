import { memo, type ReactElement, useMemo, useState } from 'react'
import { CaretDownIcon, CaretRightIcon, CheckIcon } from '@phosphor-icons/react'

import {
  Button,
  CascadingMenu,
  type CascadingMenuSubmenuLayout,
  Text,
} from '@velaros/ui-foundation'

import type { ChatProviderId } from '@shared/types'
import type { ModelSelectOption, ProviderModelSelectOption } from '@utils/model/modelOptions.utils'

export interface ProviderModelSelectionControlProps {
  label: string
  provider: ChatProviderId
  model: string
  providers: ProviderModelSelectOption[]
  disabled?: boolean
  className?: string
  /** 与聊天加号菜单一致：窄条或弹窗内用堆叠子菜单 */
  submenuLayout?: CascadingMenuSubmenuLayout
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
  submenuLayout = 'flyout',
  onChange,
}: ProviderModelSelectionControlProps): ReactElement {
  const isInlineSubmenus = submenuLayout === 'inline'
  const SubmenuDisclosureIcon = isInlineSubmenus ? CaretDownIcon : CaretRightIcon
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
  const isDisabled = disabled || providers.isEmpty

  return (
    <CascadingMenu
      open={open}
      onOpenChange={setOpen}
      activeSubmenuId={effectiveActiveProvider}
      onActiveSubmenuChange={setActiveProvider}
      onCloseSubmenus={() => setActiveProvider(toNullable(selectedProvider?.value))}
      side="top"
      align="start"
      sideOffset={8}
      submenuAlign="bottom"
      widthStrategy="content"
      submenuLayout={submenuLayout}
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
              const active = option.value === effectiveActiveProvider
              const submenuTriggerProps = isInlineSubmenus
                ? {
                    className: menu.classes.item,
                    role: 'menuitem',
                    'data-cascading-menu-submenu-trigger': 'true',
                    'data-active': active ? 'true' : undefined,
                    'aria-expanded': active,
                    onClick: () => menu.openSubmenu(option.value),
                  }
                : menu.getSubmenuTriggerProps<HTMLButtonElement>(option.value, {
                    className: menu.classes.item,
                    role: 'menuitem',
                  })

              return (
                <Button
                  key={option.value}
                  variant="ghost"
                  size="block"
                  {...submenuTriggerProps}
                  data-selected={selected ? 'true' : undefined}
                  title={option.description || option.label}
                >
                  <Text className={menu.classes.itemLabel}>{option.label}</Text>
                  <SubmenuDisclosureIcon size={12} className={menu.classes.disclosure} />
                </Button>
              )
            })}
          </div>

          {activeProviderOption && (
            <div {...menu.getSubmenuPanelProps()}>
              <div className={menu.classes.sectionList}>
                {activeProviderOption.models.map((option: ModelSelectOption) => {
                  const selected = activeProviderOption.value === provider && option.value === model

                  return (
                    <Button
                      key={option.value}
                      variant="ghost"
                      size="block"
                      className={menu.classes.item}
                      data-selected={selected ? 'true' : undefined}
                      title={option.description || option.label}
                      onClick={() => {
                        onChange(activeProviderOption.value, option.value)
                        menu.close()
                      }}
                    >
                      <Text className={menu.classes.itemLabel}>{option.label}</Text>
                      {selected && <CheckIcon size={10} className={menu.classes.check} />}
                    </Button>
                  )
                })}
              </div>
            </div>
          )}
        </>
      )}
    </CascadingMenu>
  )
}

export const ProviderModelSelectionControl = memo(ProviderModelSelectionControlImpl)
ProviderModelSelectionControl.displayName = 'ProviderModelSelectionControl'
