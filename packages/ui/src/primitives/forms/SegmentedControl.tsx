import React, { memo } from 'react'

import { Button } from '@velaros/ui/primitives/buttons/Button'

import { cn } from '../../lib/cn'

interface SegmentOption<T extends string> {
  value: T
  label: string
}

interface SegmentedControlProps<T extends string> {
  className?: string
  value: T
  options: Array<SegmentOption<T>>
  onChange: (value: T) => void
}

function SegmentedControlImpl<T extends string>({
  className,
  value,
  options,
  onChange,
}: SegmentedControlProps<T>): React.ReactElement {
  return (
    <div data-slot="segmented-control" className={cn('velar-segmented-control', className)}>
      {options.map((option) => {
        const isActive = option.value === value

        return (
          <Button
            key={option.value}
            variant="ghost"
            size="sm"
            className={cn(
              'velar-segmented-control-item',
              isActive ? 'velar-segmented-control-active' : 'velar-segmented-control-inactive'
            )}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </Button>
        )
      })}
    </div>
  )
}

export const SegmentedControl = memo(SegmentedControlImpl) as <T extends string>(
  props: SegmentedControlProps<T>
) => React.ReactElement
;(SegmentedControl as React.NamedExoticComponent).displayName = 'SegmentedControl'
