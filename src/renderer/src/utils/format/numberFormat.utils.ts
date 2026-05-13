export function formatExactNumber(locale: string, value: number): string {
  return new Intl.NumberFormat(locale).format(value)
}

/** Compact percent label for badges ('0%', '<1%', one decimal below 10%, integer from 10%). */
export function formatBadgePercent(percent: number): string {
  if (percent <= 0) {
    return '0%'
  }

  if (percent < 1) {
    return '<1%'
  }

  if (percent >= 10) {
    return `${Math.round(percent)}%`
  }

  return `${percent.toFixed(1)}%`
}
