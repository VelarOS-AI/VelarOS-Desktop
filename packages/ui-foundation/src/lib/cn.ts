import { type ClassValue,clsx } from 'clsx'
import { twMerge } from 'tailwind-merge'

/** 合并类名；宿主传入工具类时会消解冲突项。 */
export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs))
}
