import { useEffect, useState } from 'react'
import { readCache, writeCache } from './browserCache'

export type Theme = 'dark' | 'light'

const isTheme = (value: unknown): value is Theme => value === 'dark' || value === 'light'

/** 主题只落在 `<html data-theme>` 上, 样式表靠它翻 token; 选择记在本地, 下次打开保持。 */
export function useTheme() {
  const [theme, setTheme] = useState<Theme>(() => readCache<Theme>('atlasTheme', 'dark', isTheme))
  useEffect(() => {
    document.documentElement.dataset.theme = theme
    writeCache('atlasTheme', theme)
  }, [theme])
  return { theme, setTheme }
}
