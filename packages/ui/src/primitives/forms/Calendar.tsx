import { memo, type ReactElement, useState } from 'react'
import { CalendarBlankIcon, XIcon } from '@phosphor-icons/react'
import { DayPicker, type DayPickerProps } from 'react-day-picker'
import { enUS, zhCN } from 'react-day-picker/locale'

import { cn } from '../../lib/cn'
import { Button } from '../buttons/Button'
import { Popover, PopoverAnchor, PopoverContent } from '../overlays/Popover'

import {
  calendarDateValueToDate,
  dateToCalendarDateValue,
  dateToCalendarMonthValue,
  formatCalendarDateDisplay,
  getTodayCalendarDateValue,
} from './calendarDate'

export interface CalendarProps {
  ariaLabel?: string
  className?: string
  disabled?: boolean
  localeCode?: 'en-US' | 'zh-CN'
  monthValue?: LooseOptional<string>
  onChange: (value: string) => void
  onMonthChange?: (value: string) => void
  value?: LooseOptional<string>
  weekStartsOn?: 0 | 1 | 2 | 3 | 4 | 5 | 6
}

const calendarClassNames: DayPickerProps['classNames'] = {
  button_next: 'velar-calendar-nav-button velar-calendar-nav-button-next',
  button_previous: 'velar-calendar-nav-button velar-calendar-nav-button-previous',
  caption_label: 'velar-calendar-month-label',
  chevron: 'velar-calendar-chevron',
  day: 'velar-calendar-day-cell',
  day_button: 'velar-calendar-day-button',
  disabled: 'velar-calendar-day-disabled',
  hidden: 'velar-calendar-day-hidden',
  month: 'velar-calendar-month',
  month_caption: 'velar-calendar-header',
  month_grid: 'velar-calendar-grid',
  months: 'velar-calendar-months',
  nav: 'velar-calendar-nav',
  outside: 'velar-calendar-day-adjacent',
  selected: 'velar-calendar-day-selected',
  today: 'velar-calendar-day-today',
  week: 'velar-calendar-week',
  weekday: 'velar-calendar-weekday',
  weekdays: 'velar-calendar-weekdays',
}

function nullableDateToOptional(value: Nullable<Date>): Date | undefined {
  return optionalWhen(isPresent(value), value as Date)
}

export const Calendar = memo(function Calendar({
  ariaLabel = 'Calendar',
  className,
  disabled = false,
  localeCode = 'zh-CN',
  monthValue,
  onChange,
  onMonthChange,
  value,
  weekStartsOn = 0,
}: CalendarProps): ReactElement {
  const selectedDate = calendarDateValueToDate(value)
  const controlledMonth = calendarDateValueToDate(monthValue)
  const defaultMonth = selectedDate ?? controlledMonth ?? new Date()

  return (
    <div className={cn('velar-calendar', className)} role="group" aria-label={ariaLabel}>
      <DayPicker
        mode="single"
        weekStartsOn={weekStartsOn}
        locale={localeCode === 'en-US' ? enUS : zhCN}
        selected={nullableDateToOptional(selectedDate)}
        defaultMonth={defaultMonth}
        month={nullableDateToOptional(controlledMonth)}
        disabled={disabled}
        disableNavigation={disabled}
        className="velar-calendar-day-picker"
        classNames={calendarClassNames}
        onMonthChange={(nextMonth) => onMonthChange?.(dateToCalendarMonthValue(nextMonth))}
        onSelect={(nextDate) => {
          if (nextDate) onChange(dateToCalendarDateValue(nextDate))
        }}
      />
    </div>
  )
})

Calendar.displayName = 'Calendar'

export interface CalendarDatePickerProps {
  ariaLabel?: string
  calendarLabel?: string
  clearLabel?: string
  disabled?: boolean
  id?: string
  onChange: (value: Nullable<string>) => void
  placeholder?: string
  todayLabel?: string
  value?: LooseOptional<string>
}

export const CalendarDatePicker = memo(function CalendarDatePicker({
  ariaLabel = 'Choose date',
  calendarLabel = 'Calendar',
  clearLabel = '清除',
  disabled = false,
  id,
  onChange,
  placeholder = '选择日期',
  todayLabel = '今天',
  value,
}: CalendarDatePickerProps): ReactElement {
  const [open, setOpen] = useState(false)
  const todayValue = getTodayCalendarDateValue()
  const displayValue = formatCalendarDateDisplay(value)

  const handleChange = (nextValue: string): void => {
    onChange(nextValue)
    setOpen(false)
  }

  const handleToday = (): void => {
    handleChange(todayValue)
  }

  const handleClear = (): void => {
    onChange(null)
    setOpen(false)
  }

  return (
    <Popover
      open={open}
      onOpenChange={(nextOpen) => {
        if (!disabled) setOpen(nextOpen)
      }}
    >
      <PopoverAnchor asChild>
        <button
          id={id}
          type="button"
          className={cn(
            'velar-calendar-date-picker-trigger',
            !displayValue && 'velar-calendar-date-picker-trigger-placeholder'
          )}
          disabled={disabled}
          aria-label={ariaLabel}
          aria-haspopup="dialog"
          aria-expanded={open}
          onClick={() => setOpen((current) => !current)}
        >
          <CalendarBlankIcon className="velar-calendar-date-picker-icon" />
          <span className="velar-calendar-date-picker-label">{displayValue || placeholder}</span>
        </button>
      </PopoverAnchor>
      <PopoverContent align="start" sideOffset={8} className="velar-calendar-date-picker-popover">
        <Calendar
          value={value}
          ariaLabel={calendarLabel}
          monthValue={value ?? todayValue}
          onChange={handleChange}
        />
        <div className="velar-calendar-date-picker-actions">
          <Button
            variant="ghost"
            size="sm"
            className="velar-calendar-date-picker-action"
            onClick={handleClear}
          >
            <XIcon size={14} />
            {clearLabel}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="velar-calendar-date-picker-action"
            onClick={handleToday}
          >
            {todayLabel}
          </Button>
        </div>
      </PopoverContent>
    </Popover>
  )
})

CalendarDatePicker.displayName = 'CalendarDatePicker'
