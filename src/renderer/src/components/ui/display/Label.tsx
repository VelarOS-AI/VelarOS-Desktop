import React, { memo } from 'react'
import * as LabelPrimitive from '@radix-ui/react-label'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/Label.module.css'

export type LabelProps = React.ComponentProps<typeof LabelPrimitive.Root>

export const Label = memo(({ className, ...props }: LabelProps): React.ReactElement => (
  <LabelPrimitive.Root
    data-slot="label"
    className={StyleUtils.cn(styles.root, className)}
    {...props}
  />
))

Label.displayName = 'Label'
