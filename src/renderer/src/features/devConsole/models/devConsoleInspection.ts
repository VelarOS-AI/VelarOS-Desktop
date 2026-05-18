interface DomOutlineEntry {
  depth: number
  tag: string
  role: Nullable<string>
  label: Nullable<string>
  id: Nullable<string>
  className: Nullable<string>
}

function getElementLabel(element: Element): Nullable<string> {
  const ariaLabel = element.getAttribute('aria-label')?.trim()
  if (ariaLabel) {
    return ariaLabel.truncate(90)
  }

  const text = element.textContent?.replace(/\s+/g, ' ').trim()
  return text ? text.truncate(90) : null
}

function shouldSkipElement(element: Element): boolean {
  const tagName = element.tagName.toLowerCase()
  return tagName === 'script' || tagName === 'style' || tagName === 'template'
}

function readClassName(element: Element): Nullable<string> {
  const className = element.getAttribute('class')?.trim()
  if (!className) {
    return null
  }

  return className.split(/\s+/).slice(0, 3).join(' ')
}

export function collectDomOutline(limit = 160): DomOutlineEntry[] {
  const body = document.body
  if (!body) {
    return []
  }

  const entries: DomOutlineEntry[] = []
  const queue: Array<{ element: Element; depth: number }> = [{ element: body, depth: 0 }]

  while (!queue.isEmpty && entries.length < limit) {
    const { element, depth } = queue.shift()!
    if (shouldSkipElement(element)) {
      continue
    }

    entries.push({
      depth,
      tag: element.tagName.toLowerCase(),
      role: element.getAttribute('role'),
      label: getElementLabel(element),
      id: element.id || null,
      className: readClassName(element),
    })

    queue.unshift(
      ...Array.from(element.children)
        .reverse()
        .map((child) => ({
          element: child,
          depth: depth + 1,
        }))
    )
  }

  return entries
}

export function formatDomOutline(entries: DomOutlineEntry[]): string {
  return entries
    .map((entry) => {
      const meta = [
        entry.role ? `role=${entry.role}` : null,
        entry.id ? `#${entry.id}` : null,
        entry.className ? `.${entry.className.replace(/\s+/g, '.')}` : null,
        entry.label ? `"${entry.label}"` : null,
      ]
        .filter((value) => !!value)
        .join(' ')

      return `${'  '.repeat(entry.depth)}<${entry.tag}>${meta ? ` ${meta}` : ''}`
    })
    .join('\n')
}
