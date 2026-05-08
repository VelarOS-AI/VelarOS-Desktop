import * as TabsPrimitive from '@radix-ui/react-tabs'
import { forwardRef, type ComponentPropsWithoutRef, type ElementRef, type ReactElement } from 'react'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/Tabs.module.css'

const Tabs = TabsPrimitive.Root

export const TabsList = forwardRef<
  ElementRef<typeof TabsPrimitive.List>,
  ComponentPropsWithoutRef<typeof TabsPrimitive.List>
>(({ className, ...props }, ref): ReactElement => (
  <TabsPrimitive.List
    ref={ref}
    data-slot="tabs-list"
    className={StyleUtils.cn(styles.list, className)}
    {...props}
  />
))

TabsList.displayName = TabsPrimitive.List.displayName

export const TabsTrigger = forwardRef<
  ElementRef<typeof TabsPrimitive.Trigger>,
  ComponentPropsWithoutRef<typeof TabsPrimitive.Trigger>
>(({ className, ...props }, ref): ReactElement => (
  <TabsPrimitive.Trigger
    ref={ref}
    data-slot="tabs-trigger"
    className={StyleUtils.cn(styles.trigger, className)}
    {...props}
  />
))

TabsTrigger.displayName = TabsPrimitive.Trigger.displayName

export const TabsContent = forwardRef<
  ElementRef<typeof TabsPrimitive.Content>,
  ComponentPropsWithoutRef<typeof TabsPrimitive.Content>
>(({ className, ...props }, ref): ReactElement => (
  <TabsPrimitive.Content
    ref={ref}
    data-slot="tabs-content"
    className={StyleUtils.cn(styles.content, className)}
    {...props}
  />
))

TabsContent.displayName = TabsPrimitive.Content.displayName

export {
  Tabs,
}
