export function formatExactNumber(locale: string, value: number): string {
  return new Intl.NumberFormat(locale).format(value)
}

export function formatRoundedKNumber(locale: string, value: number): string {
  const normalizedValue = Number.isFinite(value) ? Math.max(0, value) : 0
  const roundedThousands = Math.round(normalizedValue / 1_000)
  // ≥1M 用 M 档("1M"/"1.5M"),避免超大窗口(1M 上下文)显示成 "1,000k"。
  if (roundedThousands >= 1_000) {
    const millions = roundedThousands / 1_000
    return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(millions)}M`
  }

  return `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(roundedThousands)}k`
}

/** Compact percent label for badges ('0%', '<1%', one decimal below 10%, integer from 10%). */
export function formatBadgePercent(percent: number): string {
  if (percent <= 0) return '0%'

  if (percent < 1) return '<1%'

  if (percent >= 10) return `${Math.round(percent)}%`

  return `${percent.toFixed(1)}%`
}
