export function resolveScheduledTaskSelection(
  currentTaskId: Nullable<string>,
  clickedTaskId: string
): Nullable<string> {
  return currentTaskId === clickedTaskId ? null : clickedTaskId
}
