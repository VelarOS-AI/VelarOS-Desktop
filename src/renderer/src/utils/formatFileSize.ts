/** 聊天附件沿用原有 KB/MB 表示，下载进度使用明确的二进制单位。 */
export function formatFileSize(bytes: number, notation: 'iec' | 'jedec' = 'jedec'): string {
  if (bytes < 1024) return `${bytes} B`
  const inMiB = bytes >= 1024 ** 2
  const size = (bytes / (inMiB ? 1024 ** 2 : 1024)).toFixed(1)
  if (notation === 'iec') return `${Number(size)} ${inMiB ? 'MiB' : 'KiB'}`
  return `${size} ${inMiB ? 'MB' : 'KB'}`
}
