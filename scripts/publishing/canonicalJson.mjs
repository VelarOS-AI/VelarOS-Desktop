// 用途：为发布目录签名、验签和清单比较提供同一份确定性 JSON 序列化。

function canonicalize(value) {
  if (Array.isArray(value)) return value.map(canonicalize)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.keys(value)
      .filter((key) => value[key] !== undefined)
      .sort()
      .map((key) => [key, canonicalize(value[key])])
  )
}

export function canonicalJson(value) {
  return JSON.stringify(canonicalize(value))
}
