import { useEffect, useSyncExternalStore } from 'react'
import { readCache, writeCache } from './browserCache'

export type Theme = 'dark' | 'light'

const isTheme = (value: unknown): value is Theme => value === 'dark' || value === 'light'

/** 主题只落在 `<html data-theme>` 上, 样式表靠它翻 token; 选择记在本地, 下次打开保持。
 *  多个组件各自调用 useTheme, 状态必须共享: 切换后图谱等实例要同步拿到新主题。 */
let current: Theme = readCache<Theme>('atlasTheme', 'dark', isTheme)
const listeners = new Set<() => void>()

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function setTheme(next: Theme) {
  if (next === current) return
  current = next
  document.documentElement.dataset.theme = next
  writeCache('atlasTheme', next)
  listeners.forEach((listener) => listener())
}

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, () => current)
  useEffect(() => {
    document.documentElement.dataset.theme = theme
  }, [theme])
  return { theme, setTheme }
}
