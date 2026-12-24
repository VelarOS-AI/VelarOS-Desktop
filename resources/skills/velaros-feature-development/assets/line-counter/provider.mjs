export function count({ text }) {
  return text.split(/\r\n|\r|\n/u).filter((line) => line.trim().length > 0).length
}
