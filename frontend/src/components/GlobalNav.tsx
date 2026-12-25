/**
 * 全局导航栏 —— 常驻所有页面的唯一一条顶栏。
 *
 * 为什么要它：改动前每个页面（图谱/检索/下载/酶详情）各自复制了一份「品牌 +
 * 搜索 + 导航 + 工具」，而且各有微妙差异 —— 检索集在下载页消失、搜索框语义
 * 逐页变化、「检索集」在详情页被挤成竖排。用户没法建立稳定的心智模型。
 *
 * 分层原则（这是本次重构的核心）：
 *   全局栏 = 「去哪里」——品牌、搜索、下载清单、跨页面入口（检索集 / 帮助 /
 *            队列 / 语言）；BLAST 与结构检索从检索方式下拉进入
 *   页面工具条 = 「这一页做什么」——搜索框、模式切换、筛选、导出设置
 *
 * 搜索框和图谱、列表、卡片切换放在搜索页的工具栏。
 */
import { ChevronDown, Languages, ListChecks, Menu, Moon, Search, Sun, Undo2 } from 'lucide-react'
import type { View } from '../lib/entities'
import type { Theme } from '../lib/theme'
import { LANGS, useLang, useT } from '../lib/i18n'
import { SearchSetControl } from './SearchSetControl'
import { AssistantTrigger } from './DatabaseAssistant'
import { WorkspaceDialog } from './WorkspaceDialog'
import { useEffect, useRef, useState } from 'react'
import '../styles/keyboard.css'

export type NavView = View

const staticWordmark = '/atlas-wordmark.png'
let animationFile: Promise<Blob> | undefined

function Wordmark() {
  const [src, setSrc] = useState<string>()
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => {
    let active = true
    let url: string | undefined
    animationFile ??= fetch('/atlas-wordmark-writing.png').then(response => {
      if (!response.ok) throw new Error('Wordmark unavailable')
      return response.blob()
    }).catch(error => {
      animationFile = undefined
      throw error
    })
    animationFile.then(blob => {
      if (!active) return
      // A fresh image URL starts playback at frame one on every page visit.
      url = URL.createObjectURL(blob)
      setSrc(url)
    }).catch(() => {
      if (active) setSrc(staticWordmark)
    })
    return () => {
      active = false
      window.clearTimeout(timer.current)
      if (url) URL.revokeObjectURL(url)
    }
  }, [])

  return <img className="global-nav-wordmark" width={850} height={144} alt="Starase Atlas"
    src={src ?? staticWordmark} style={{ visibility: src ? undefined : 'hidden' }}
    onLoad={() => {
      if (src && src !== staticWordmark) timer.current = window.setTimeout(() => setSrc(staticWordmark), 3000)
    }}
    onError={() => setSrc(staticWordmark)} />
}

const PRIMARY = [
  { view: 'home', label: 'Search', icon: Search, hint: 'Search' },
  { view: 'downloads', label: 'Download list', icon: ListChecks, hint: 'Open download list' },
] as const

export function GlobalNav({
  pageUrl,
  dialogRequest,
  view,
  onNavigate,
  searchSet,
  onSearchSetChange,
  queueCount,
  onOpenTour,
  onReturnPathway,
  onOpenAssistant,
  theme,
  onToggleTheme,
}: {
  pageUrl: string
  dialogRequest?: { name: 'workspace' | 'shortcuts' }
  view: NavView
  onNavigate: (next: NavView) => void
  searchSet: string[]
  onSearchSetChange: (next: string[]) => void
  queueCount: number
  onOpenTour?: () => void
  onOpenAssistant?: () => void
  onReturnPathway?: () => void
  theme: Theme
  onToggleTheme: () => void
}) {
  const t = useT()
  const { lang, setLang } = useLang()
  const help = useRef<HTMLDialogElement>(null)
  const workspace = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    if (!dialogRequest) return
    const dialog = dialogRequest.name === 'workspace' ? workspace : help
    dialog.current?.showModal()
  }, [dialogRequest])
  const zh = lang === 'zh'
  const shortcuts = [
    ['/', zh ? '聚焦搜索框' : 'Focus search'],
    ['?', zh ? '查看快捷键' : 'Show shortcuts'],
    ['Tab', zh ? '切换控件，按住 Shift 反向切换' : 'Next control, Shift for previous'],
    ['↑ ↓ ← →', zh ? '星图平移，聚焦光点后切换光点' : 'Pan the map or move between focused dots'],
    ['+ / −', zh ? '缩放星图' : 'Zoom the map'],
    ['Ctrl / ⌘ + 1', zh ? '切换到图谱视图' : 'Graph view'],
    ['Ctrl / ⌘ + 2', zh ? '切换到列表视图' : 'List view'],
    ['Ctrl / ⌘ + 3', zh ? '切换到卡片视图' : 'Cards view'],
    ['Enter', zh ? '进入星图选点，再按一次查看化合物' : 'Focus a dot, then open its details'],
    ['Esc', zh ? '退出选点或关闭当前窗口' : 'Leave dot navigation or close a dialog'],
    ['Ctrl / ⌘ + Z', zh ? '撤销清单操作' : 'Undo a list change'],
    ['Ctrl / ⌘ + Shift + Z', zh ? '重做清单操作' : 'Redo a list change'],
  ]
  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat || event.altKey || event.ctrlKey || event.metaKey) return
      if (event.key !== '/' && event.key !== '?') return
      if (event.target instanceof Element && event.target.closest('input, textarea, select, [contenteditable], [role="textbox"]')) return
      if (document.querySelector('dialog[open], :popover-open, [aria-modal="true"]:not([aria-hidden="true"] *)')) return
      if (event.key === '?') {
        event.preventDefault()
        help.current?.showModal()
      } else if (view === 'home' || view === 'search') {
        const page = document.querySelector(view === 'home' ? '.home-map-page:not(.map-hidden):has(.atlas-live-stage)' : '.search-table-page:not(.map-hidden)')
        if (!page) return
        event.preventDefault()
        page.querySelector<HTMLButtonElement>('.home-search-band.is-collapsed button')?.click()
        requestAnimationFrame(() => page.querySelector<HTMLInputElement>('.home-search-input, .pw-slot-input')?.focus())
      }
    }
    document.addEventListener('keydown', handleShortcut)
    return () => document.removeEventListener('keydown', handleShortcut)
  }, [view])

  return (
    <header className="global-nav" role="banner">
      <a
        href="/"
        className="global-nav-brand"
        onClick={event => {
          if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
          event.preventDefault()
          onNavigate('home')
        }}
        title={t('Back to the Atlas home map')}
      >
        <span className="global-nav-logo">
          <img src="/atlas-symbol.png" alt="" />
        </span>
        <Wordmark key={pageUrl} />
      </a>

      <nav className="global-nav-primary" aria-label={t('Global navigation')}>
        {PRIMARY.map(({ view: target, label, icon: Icon, hint }) => {
          // 酶详情页属于「检索」这一支，所以高亮检索。
          const active = view === target || (target === 'home' && (view === 'search' || view === 'enzyme'))
          return (
            <button
              key={target}
              type="button"
              className={`global-nav-tab${target === 'downloads' ? ' global-nav-downloads' : ''}${active ? ' is-active' : ''}`}
              onClick={() => {
                if (target === 'home' && (view === 'home' || view === 'search')) {
                  document.querySelector<HTMLInputElement>('.home-map-page:not(.map-hidden) .home-search-input')?.focus()
                } else onNavigate(target)
              }}
              aria-current={active ? 'page' : undefined}
              title={t(hint)}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{target === 'home' && zh ? '搜索' : t(label)}</span>
              {target === 'downloads' && queueCount > 0 && <span className="global-nav-downloads-badge">{queueCount}</span>}
            </button>
          )
        })}
        <details className="global-nav-menu">
          <summary className="global-nav-tab" aria-label={t('Help')} title={t('Help')}><Menu size={16} aria-hidden="true" /><span>{t('Help')}</span><ChevronDown className="global-nav-chevron" size={15} aria-hidden="true" /></summary>
          <div className="global-nav-menu-popover">
            <button type="button" aria-haspopup="dialog" onClick={event => {
              const menu = event.currentTarget.closest('details')
              menu?.removeAttribute('open')
              menu?.querySelector('summary')?.focus()
              workspace.current?.showModal()
            }}>{zh ? '个性化工作区' : 'Personal workspace'}</button>
            <button type="button" aria-haspopup="dialog" onClick={event => {
              const menu = event.currentTarget.closest('details')
              menu?.removeAttribute('open')
              menu?.querySelector('summary')?.focus()
              help.current?.showModal()
            }}>{zh ? '快捷键' : 'Keyboard shortcuts · ?'}</button>
            {onOpenTour && <button type="button" onClick={event => {
              event.currentTarget.closest('details')?.removeAttribute('open')
              onOpenTour()
            }}>{lang === 'zh' ? '新手引导' : 'Guided tour'}</button>}
            <div className="global-nav-menu-set"><SearchSetControl value={searchSet} onChange={onSearchSetChange} /></div>
          </div>
        </details>
      </nav>

      <WorkspaceDialog dialog={workspace} />
      <dialog className="keyboard-help" ref={help} aria-labelledby="keyboard-title"
        onKeyDown={event => event.stopPropagation()}>
        <h2 id="keyboard-title">{zh ? '键盘快捷键' : 'Keyboard shortcuts'}</h2>
        <dl>{shortcuts.map(([key, label]) => (
          <div key={key}><dt>{label}</dt><dd><kbd>{key}</kbd></dd></div>
        ))}</dl>
        <button type="button" onClick={() => help.current?.close()}>{t('Close')}</button>
      </dialog>
      <div className="global-nav-tools">
        {onReturnPathway && (
          <button type="button" className="return-pathway" onClick={onReturnPathway}
            title={zh ? '返回原通路' : 'Return to pathway'} aria-label={zh ? '返回原通路' : 'Return to pathway'}>
            <Undo2 size={16} aria-hidden="true" />
            <span>{zh ? '返回原通路' : 'Return to pathway'}</span>
          </button>
        )}
        {onOpenAssistant && (
          <>
            <AssistantTrigger onOpen={onOpenAssistant} />
            <span className="global-nav-divider" aria-hidden="true" />
          </>
        )}
        <button type="button" className="global-nav-theme" onClick={onToggleTheme}
          title={theme === 'dark' ? (zh ? '切换到浅色模式' : 'Switch to light mode') : (zh ? '切换到深色模式' : 'Switch to dark mode')}
          aria-label={theme === 'dark' ? (zh ? '切换到浅色模式' : 'Switch to light mode') : (zh ? '切换到深色模式' : 'Switch to dark mode')}>
          {theme === 'dark' ? <Sun size={15} aria-hidden="true" /> : <Moon size={15} aria-hidden="true" />}
        </button>
        <div className="global-nav-lang" role="group" aria-label="Language / 语言">
          <Languages size={13} aria-hidden="true" />
          {LANGS.map((option) => (
            <button
              key={option.value}
              type="button"
              className={`global-nav-lang-option${lang === option.value ? ' is-active' : ''}`}
              onClick={() => setLang(option.value)}
              title={option.title}
              aria-pressed={lang === option.value}
            >
              {option.label}
            </button>
          ))}
        </div>
      </div>
    </header>
  )
}
