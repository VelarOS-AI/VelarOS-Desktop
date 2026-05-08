import React, { memo } from 'react'
import { Button } from '@/components/ui/buttons/Button'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/SegmentedControl.module.css'

interface SegmentOption<T extends string> {
  value: T
  label: string
}

interface SegmentedControlProps<T extends string> {
  className?: string
  value: T
  options: SegmentOption<T>[]
  onChange: (value: T) => void
}

const cx = StyleUtils.bindCx(styles)

function SegmentedControlImpl<T extends string>({
  className,
  value,
  options,
  onChange,
}: SegmentedControlProps<T>): React.ReactElement {
  return (
    <div data-slot="segmented-control" className={StyleUtils.cn(styles.root, className)}>
      {options.map((option) => {
        const isActive = option.value === value

        return (
          <Button
            key={option.value}
            type="button"
            variant="ghost"
            size="sm"
            className={cx('item', isActive ? 'active' : 'inactive')}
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
