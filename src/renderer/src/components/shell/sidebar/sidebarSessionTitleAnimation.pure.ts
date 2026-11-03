import { isEmpty } from '@velaros-ai/velaros/core'
type SidebarSessionTitleAnimationPhase = 'clear' | 'type' | 'done'

export interface SidebarSessionTitleAnimationFrame {
  text: string
  phase: SidebarSessionTitleAnimationPhase
  caretVisible: boolean
}

const FastTitleAnimationThreshold = 8
const DefaultTitleAnimationStepMs = 42
const FastTitleAnimationStepMs = 26

function splitTitleCharacters(title: string): string[] {
  return Array.from(title)
}

function joinTitleCharacters(characters: readonly string[], end: number): string {
  return characters.slice(0, end).join('')
}

export function getSidebarSessionTitleAnimationStepMs(title: string): number {
  return splitTitleCharacters(title).length > FastTitleAnimationThreshold
    ? FastTitleAnimationStepMs
    : DefaultTitleAnimationStepMs
}

export function getSidebarSessionTitleDoneFrame(title: string): SidebarSessionTitleAnimationFrame {
  return {
    text: title,
    phase: 'done',
    caretVisible: false,
  }
}

export function buildSidebarSessionTitleAnimationFrames(
  previousTitle: string,
  nextTitle: string
): SidebarSessionTitleAnimationFrame[] {
  if (previousTitle === nextTitle) return [getSidebarSessionTitleDoneFrame(nextTitle)]

  const previousCharacters = splitTitleCharacters(previousTitle)
  const nextCharacters = splitTitleCharacters(nextTitle)
  const frames: SidebarSessionTitleAnimationFrame[] = []

  for (let index = previousCharacters.length; index > 0; index -= 1) {
    frames.push({
      text: joinTitleCharacters(previousCharacters, index),
      phase: 'clear',
      caretVisible: true,
    })
  }

  if (isEmpty(nextCharacters)) {
    frames.push(getSidebarSessionTitleDoneFrame(''))
    return frames
  }

  frames.push({
    text: '',
    phase: 'type',
    caretVisible: true,
  })

  for (let index = 1; index <= nextCharacters.length; index += 1) {
    const isDone = index === nextCharacters.length
    frames.push({
      text: joinTitleCharacters(nextCharacters, index),
      phase: isDone ? 'done' : 'type',
      caretVisible: !isDone,
    })
  }

  return frames
}
