import {
  forwardRef,
  memo,
  type ComponentPropsWithoutRef,
  type ReactElement,
  type ReactNode,
} from 'react'
import { StyleUtils } from '@/utils/style/style.utils'
import styles from '@/styles/ui/Settings.module.css'

export interface SettingsSectionProps extends ComponentPropsWithoutRef<'section'> {
  title: string
  description?: string
  /** Inline controls to the right of the section title (e.g. refresh). */
  titleAddon?: ReactNode
}

export const SettingsSection = memo(({
  title,
  description,
  titleAddon,
  className,
  children,
  ...props
}: SettingsSectionProps): ReactElement => (
  <section data-slot="settings-section" className={StyleUtils.cn(styles.section, className)} {...props}>
    <div className={styles.sectionHeader}>
      <div className={styles.sectionTitleRow}>
        <h2 className={styles.sectionTitle}>{title}</h2>
        {titleAddon ? <div className={styles.sectionTitleAddon}>{titleAddon}</div> : null}
      </div>
      {!!description && <p className={styles.sectionDescription}>{description}</p>}
    </div>
    {children}
  </section>
))

SettingsSection.displayName = 'SettingsSection'

export const SettingsCard = memo(forwardRef<HTMLDivElement, ComponentPropsWithoutRef<'div'>>(({
  className,
  ...props
}, ref): ReactElement => (
  <div
    ref={ref}
    data-slot="settings-card"
    className={StyleUtils.cn(styles.card, className)}
    {...props}
  />
)))

SettingsCard.displayName = 'SettingsCard'

export interface SettingsRowProps extends ComponentPropsWithoutRef<'div'> {
  title: string
  description?: string
  action?: ReactNode
}

export const SettingsRow = memo(({
  title,
  description,
  action,
  className,
  children,
  ...props
}: SettingsRowProps): ReactElement => (
  <div data-slot="settings-row" className={StyleUtils.cn(styles.row, className)} {...props}>
    <div className={styles.rowMeta}>
      <div className={styles.rowTitleWrap}>
        <p className={styles.rowTitle}>{title}</p>
        {!!action && <span className={styles.rowAction}>{action}</span>}
      </div>
      {!!description && <p className={styles.rowDescription}>{description}</p>}
    </div>
    <div className={styles.rowControl}>{children}</div>
  </div>
))

SettingsRow.displayName = 'SettingsRow'
