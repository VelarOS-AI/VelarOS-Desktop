export function resolveStreamingRevealStepCharacters(backlogCharacters: number): number {
  if (backlogCharacters <= 96) return 1
  if (backlogCharacters <= 512) return Math.min(4, backlogCharacters)
  if (backlogCharacters <= 2048) return Math.min(12, backlogCharacters)
  if (backlogCharacters <= 8192) return Math.min(32, backlogCharacters)
  return Math.min(64, backlogCharacters)
}
