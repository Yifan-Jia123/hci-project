import { useLayoutEffect, useRef, type ClipboardEvent, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Dna, Hexagon, Route, Search, X } from 'lucide-react'
import { useLang, useT } from '../lib/i18n'

type PageMode = 'enzyme' | 'pathway'
type Tool = 'blast' | 'structure'
type Mode = PageMode | Tool
export type SearchToolRequest = {
  tool: Tool
  text?: string
  returnTo?: (mode: PageMode) => void
}

export const inchikeyPattern = /^[A-Z]{14}-[A-Z]{10}-[A-Z]$/i

function SearchModes({ mode, onSelect }: { mode: Mode; onSelect: (next: Mode) => void }) {
  const zh = useLang().lang === 'zh'
  const t = useT()
  const options = [
    ['enzyme', Search, zh ? '关键词' : 'Text', zh ? '关键词检索' : 'Text search'],
    ['pathway', Route, zh ? '通路' : 'Pathway', t('Pathway search')],
    ['blast', Dna, 'BLAST', t('BLAST homolog search')],
    ['structure', Hexagon, zh ? '结构' : 'Structure', t('Structure search')],
  ] as const

  return (
    <div className="home-search-modes" role="group" aria-label={zh ? '检索方式' : 'Search mode'}>
      {options.map(([value, Icon, label, title]) => (
        <button key={value} type="button" className={mode === value ? 'is-active' : ''}
          aria-pressed={mode === value} title={title} aria-label={title}
          aria-haspopup={value === 'blast' || value === 'structure' ? 'dialog' : undefined}
          onClick={() => onSelect(value)}>
          <Icon size={16} aria-hidden="true" />{label}
        </button>
      ))}
    </div>
  )
}

export function SearchConsole({ mode, onModeChange, onOpenTool, views, children }: {
  mode: PageMode
  onModeChange: (mode: PageMode) => void
  onOpenTool: (request: SearchToolRequest) => void
  views: ReactNode
  children: ReactNode
}) {
  const body = useRef<HTMLDivElement>(null)
  function selectPage(next: PageMode) {
    onModeChange(next)
    requestAnimationFrame(() => body.current?.querySelector<HTMLInputElement>('.home-search-input, .pw-slot-input')?.focus())
  }
  function select(next: Mode, text?: string) {
    if (next === 'blast' || next === 'structure') onOpenTool({ tool: next, text, returnTo: selectPage })
    else selectPage(next)
  }
  // Intercept only unambiguous formats. A name, ID or partial paste stays a keyword.
  function paste(event: ClipboardEvent<HTMLDivElement>) {
    if (mode !== 'enzyme' || !(event.target instanceof HTMLInputElement)) return
    const { value, selectionStart, selectionEnd } = event.target
    if (value && (selectionStart !== 0 || selectionEnd !== value.length)) return
    const raw = event.clipboardData.getData('text/plain').trim()
    const key = raw.replace(/^InChIKey\s*=\s*/i, '')
    if (/^>[^\r\n]*\r?\n\s*[a-z]/i.test(raw)) select('blast', raw)
    else if (inchikeyPattern.test(key)) select('structure', key.toUpperCase())
    else if (/^SMILES\s*=\s*\S+/i.test(raw)) select('structure', raw.replace(/^SMILES\s*=\s*/i, ''))
    else return
    event.preventDefault()
  }
  return (
    <div className={`home-search-console is-${mode}`}>
      <div className="home-search-toolbar">
        <SearchModes mode={mode} onSelect={select} />
        <div className="home-search-toolbar-right">{views}</div>
      </div>
      <div className="home-search-body" key={mode} ref={body} onPaste={paste}>{children}</div>
    </div>
  )
}

/** A single native dialog keeps the header in place while switching editors.
 * The editors stay mounted so a return visit retains both drafts and results. */
export function SearchToolPanel({ request, onOpenTool, onClose, children }: {
  request: SearchToolRequest | null
  onOpenTool: (request: SearchToolRequest) => void
  onClose: () => void
  children: ReactNode
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const t = useT()
  const tool = request?.tool
  useLayoutEffect(() => {
    const panel = dialog.current!
    if (!tool) {
      panel.close()
      return
    }
    if (!panel.open) panel.showModal()
    panel.querySelector<HTMLElement>('section:not([hidden]) [data-tool-input]')?.focus()
    panel.scrollTop = 0
  }, [tool])

  return createPortal(
    <dialog ref={dialog} className="search-tool-panel" aria-labelledby="search-tool-title"
      onCancel={event => { event.preventDefault(); onClose() }}
      onClick={event => {
        if (event.target !== event.currentTarget) return
        const { left, right, top, bottom } = event.currentTarget.getBoundingClientRect()
        if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) onClose()
      }}>
      {request && (
        <header className="search-tool-header">
          {request.returnTo && <SearchModes mode={request.tool} onSelect={next => {
            if (next === request.tool) return
            if (next === 'blast' || next === 'structure') onOpenTool({ tool: next, returnTo: request.returnTo })
            else {
              onClose()
              request.returnTo?.(next)
            }
          }} />}
          <h2 id="search-tool-title">{t(tool === 'blast' ? 'BLAST homolog search' : 'Structure search')}</h2>
          <button type="button" className={`${tool}-drawer-close`} onClick={onClose} title={t('Close')} aria-label={t('Close')}>
            <X size={18} aria-hidden="true" />
          </button>
        </header>
      )}
      {children}
    </dialog>, document.body,
  )
}
