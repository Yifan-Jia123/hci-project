/**
 * 全局导航栏 —— 常驻所有页面的唯一一条顶栏。
 *
 * 为什么要它：改动前每个页面（图谱/检索/下载/酶详情）各自复制了一份「品牌 +
 * 搜索 + 导航 + 工具」，而且各有微妙差异 —— 检索集在下载页消失、搜索框语义
 * 逐页变化、「检索集」在详情页被挤成竖排。用户没法建立稳定的心智模型。
 *
 * 分层原则（这是本次重构的核心）：
 *   全局栏 = 「去哪里」——品牌、三个主入口、跨页面工具（检索集 / BLAST /
 *            结构检索 / 队列 / 语言）
 *   页面工具条 = 「这一页做什么」——搜索框、模式切换、筛选、导出设置
 *
 * 所以这里**不放搜索框**：首页搜的是图谱、检索页搜的是结果集，语义不同，
 * 塞进全局栏只会重新制造歧义。
 */
import { ChevronDown, Languages, ListChecks, Menu, Network, Search, Undo2 } from 'lucide-react'
import type { View } from '../lib/entities'
import { LANGS, useLang, useT } from '../lib/i18n'
import { SearchSetControl } from './SearchSetControl'
import { WorkspaceDialog } from './WorkspaceDialog'
import { useEffect, useRef } from 'react'
import '../styles/keyboard.css'

export type NavView = View

const PRIMARY = [
  { view: 'home', label: 'Graph Atlas', icon: Network, hint: 'Overview' },
  { view: 'search', label: 'Search library', icon: Search, hint: 'Search library' },
  { view: 'downloads', label: 'Download list', icon: ListChecks, hint: 'Open download list' },
] as const

export function GlobalNav({
  view,
  onNavigate,
  searchSet,
  onSearchSetChange,
  queueCount,
  onOpenBlast,
  onOpenStructure,
  onOpenTour,
  onReturnPathway,
}: {
  view: NavView
  onNavigate: (next: NavView) => void
  searchSet: string[]
  onSearchSetChange: (next: string[]) => void
  queueCount: number
  onOpenBlast: () => void
  onOpenStructure: () => void
  onOpenTour?: () => void
  onReturnPathway?: () => void
}) {
  const t = useT()
  const { lang, setLang } = useLang()
  const help = useRef<HTMLDialogElement>(null)
  const workspace = useRef<HTMLDialogElement>(null)
  const zh = lang === 'zh'
  const shortcuts = [
    ['/', zh ? '聚焦首页或检索库的搜索框' : 'Focus map or library search'],
    ['?', zh ? '查看快捷键' : 'Show shortcuts'],
    ['Tab', zh ? '切换控件，按住 Shift 反向切换' : 'Next control, Shift for previous'],
    ['↑ ↓ ← →', zh ? '星图平移，聚焦光点后切换光点' : 'Pan the map or move between focused dots'],
    ['+ / −', zh ? '缩放星图' : 'Zoom the map'],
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
      <button
        type="button"
        className="global-nav-brand"
        onClick={() => onNavigate('home')}
        title={t('Back to the Atlas home map')}
      >
        <span className="global-nav-logo">
          <img src="/atlas-symbol.png" alt="" />
        </span>
        <img className="global-nav-wordmark" src="/atlas-wordmark.png" alt="Starase Atlas" />
      </button>

      <nav className="global-nav-primary" aria-label={t('Global navigation')}>
        {PRIMARY.map(({ view: target, label, icon: Icon, hint }) => {
          // 酶详情页属于「检索」这一支，所以高亮检索。
          const active = view === target || (target === 'search' && view === 'enzyme')
          return (
            <button
              key={target}
              type="button"
              className={`global-nav-tab${target === 'downloads' ? ' global-nav-downloads' : ''}${active ? ' is-active' : ''}`}
              onClick={() => onNavigate(target)}
              aria-current={active ? 'page' : undefined}
              title={t(hint)}
            >
              <Icon size={16} aria-hidden="true" />
              <span>{t(label)}</span>
              {target === 'downloads' && queueCount > 0 && <span className="global-nav-downloads-badge">{queueCount}</span>}
            </button>
          )
        })}
        <details className="global-nav-menu">
          <summary className="global-nav-tab" aria-label={t('Tools')} title={t('Tools')}><Menu size={16} aria-hidden="true" /><span>{t('Tools')}</span><ChevronDown className="global-nav-chevron" size={15} aria-hidden="true" /></summary>
          <div className="global-nav-menu-popover">
            <button type="button" onClick={(event) => { event.currentTarget.closest('.global-nav-menu')?.removeAttribute('open'); onOpenBlast() }}>{t('BLAST homolog search')}</button>
            <button type="button" onClick={(event) => { event.currentTarget.closest('.global-nav-menu')?.removeAttribute('open'); onOpenStructure() }}>{t('Structure search')}</button>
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
