// 用途：为工具使用离线统计解析可预期的本地日期边界。

const PlainDatePattern = /^(\d{4})-(\d{2})-(\d{2})$/

function parseToolUsageDateBoundary(value, boundary = 'start') {
  if (!value) return undefined

  const match = PlainDatePattern.exec(value)
  if (match) {
    const year = Number(match[1])
    const monthIndex = Number(match[2]) - 1
    const day = Number(match[3])
    const date =
      boundary === 'end'
        ? new Date(year, monthIndex, day, 23, 59, 59, 999)
        : new Date(year, monthIndex, day, 0, 0, 0, 0)

    if (
      date.getFullYear() !== year ||
      date.getMonth() !== monthIndex ||
      date.getDate() !== day
    ) {
      return undefined
    }
    return date.getTime()
  }

  const timestamp = Date.parse(value)
  return Number.isFinite(timestamp) ? timestamp : undefined
}

export { parseToolUsageDateBoundary }
