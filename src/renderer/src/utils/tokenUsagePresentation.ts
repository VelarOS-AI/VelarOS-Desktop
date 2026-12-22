interface UsageCost {
  costUsd: number
  hasUnpricedUsage: boolean
}

export function formatCompactTokenCount(locale: string, value: number): string {
  const unit = value >= 1_000_000 ? 'M' : value >= 1_000 ? 'K' : ''
  const divisor = unit === 'M' ? 1_000_000 : unit === 'K' ? 1_000 : 1
  return `${new Intl.NumberFormat(locale, {
    maximumFractionDigits: unit === 'M' ? 2 : unit === 'K' ? 1 : 0,
  }).format(value / divisor)}${unit}`
}

export function formatUsageCost(usage: UsageCost): string {
  if (usage.hasUnpricedUsage && usage.costUsd === 0) return '—'

  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(usage.costUsd)
}
