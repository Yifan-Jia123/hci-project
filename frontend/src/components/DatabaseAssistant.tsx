import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowRight, Bot, ChevronRight, Dna, FlaskConical, Route, Send, X } from 'lucide-react'
import { NodeLinkSpin } from './GraphLoader'
import { askDatabaseAssistant } from '../api'
import type { AssistantReply } from '../api'
import { useLang, translate } from '../lib/i18n'

type Message = {
  question: string
  reply?: AssistantReply
  error?: string
}

export function AssistantTrigger({ onOpen }: { onOpen: () => void }) {
  const { lang } = useLang()
  const label = lang === 'zh' ? '打开数据库助手' : 'Open database assistant'
  return (
    <button className="database-assistant-trigger" type="button" onClick={onOpen} aria-label={label} title={label} aria-haspopup="dialog">
      <Bot size={23} />
      <span>{lang === 'zh' ? '问数据库' : 'Ask Atlas'}</span>
    </button>
  )
}

export function DatabaseAssistant({
  enzymeId,
  searchSet,
  hidden = false,
  floating,
  open,
  setOpen,
  onOpenEnzyme,
  onOpenCompound,
  onSearch,
  onOpenPathway,
}: {
  enzymeId?: string
  searchSet: string[]
  /** Hide the launcher (and any open panel) on pages where the assistant is not offered. */
  hidden?: boolean
  floating: boolean
  open: boolean
  setOpen: (open: boolean) => void
  onOpenEnzyme: (id: string) => void
  onOpenCompound: (id: string) => void
  onSearch: (query: string) => void
  onOpenPathway: (start: string, end: string) => void
}) {
  const { lang } = useLang()
  const [draft, setDraft] = useState('')
  const [messages, setMessages] = useState<Message[]>([])
  const [busy, setBusy] = useState(false)
  const inputRef = useRef<HTMLTextAreaElement | null>(null)
  const messagesRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (open) inputRef.current?.focus()
  }, [open])

  useEffect(() => {
    const list = messagesRef.current
    const latest = list?.querySelectorAll<HTMLElement>('.database-assistant-exchange')[messages.length - 1]
    if (list && latest) list.scrollTop = latest.offsetTop - 16
  }, [messages, open])

  useEffect(() => {
    if (hidden) setOpen(false)
  }, [hidden, setOpen])

  const ask = async (text: string) => {
    const question = text.trim()
    if (busy || question.length < 2) return
    setDraft('')
    setBusy(true)
    setMessages((current) => [...current, { question }])
    try {
      const reply = await askDatabaseAssistant({ question, enzymeId, sourceTypes: searchSet, language: lang })
      setMessages((current) => current.map((message, index) => index === current.length - 1 ? { ...message, reply } : message))
    } catch (error) {
      const detail = error instanceof Error ? error.message : 'Request failed'
      setMessages((current) => current.map((message, index) => index === current.length - 1 ? { ...message, error: detail } : message))
    } finally {
      setBusy(false)
    }
  }

  const examples = enzymeId
    ? (lang === 'zh' ? ['这个酶催化什么反应？', '这个酶的物种和分数是什么？'] : ['What reactions does this enzyme catalyze?', 'What is its organism and score?'])
    : (lang === 'zh' ? ['查找 limonene synthase', '查找 CHEBI:15384', '从 CHEBI:58057 到 CHEBI:15384 有通路吗？'] : ['Find limonene synthase', 'Find CHEBI:15384', 'From CHEBI:58057 to CHEBI:15384'])

  if (hidden || (!open && !floating)) return null

  return createPortal(
    <div className="database-assistant">
      {open && (
        <section className="database-assistant-panel" role="dialog" aria-label={lang === 'zh' ? '数据库助手' : 'Database assistant'}>
          <header className="database-assistant-header">
            <span className="database-assistant-title"><Bot size={18} />{lang === 'zh' ? '数据库助手' : 'Database assistant'}</span>
            <button type="button" onClick={() => setOpen(false)} aria-label={lang === 'zh' ? '关闭助手' : 'Close assistant'}><X size={18} /></button>
          </header>
          {enzymeId && (
            <div className="database-assistant-context">
              {lang === 'zh' ? '正在参考当前酶记录与数据库检索结果' : 'Using this enzyme record and database search'}
            </div>
          )}
          <div className="database-assistant-messages" ref={messagesRef} aria-live="polite">
            {messages.length === 0 && (
              <div className="database-assistant-welcome">
                <h2>{lang === 'zh' ? '想查什么？' : 'What would you like to find?'}</h2>
                <p>{enzymeId
                  ? (lang === 'zh' ? '可以问我当前酶的信息，或查找数据库中的酶和化合物。' : 'Ask about this enzyme or find enzymes and compounds in the database.')
                  : (lang === 'zh' ? '可以问我数据库中的酶、反应和化合物。' : 'Ask about enzymes, reactions and compounds in the database.')}</p>
                <div className="database-assistant-examples">
                  {examples.map((example, index) => {
                    const Icon = enzymeId || index === 0 ? Dna : index === 1 ? FlaskConical : Route
                    return <button type="button" key={example} onClick={() => void ask(example)}>
                      <Icon size={18} /><span>{example}</span><ArrowRight size={15} />
                    </button>
                  })}
                </div>
              </div>
            )}
            {messages.map((message, index) => (
              <div className="database-assistant-exchange" key={index}>
                <p className="database-assistant-question">{message.question}</p>
                {message.reply && (
                  <div className="database-assistant-answer">
                    <span className={`database-assistant-mode${message.reply.mode === 'ai' && message.reply.grounded === false ? ' is-knowledge' : ''}`}>{message.reply.mode === 'ai'
                      ? (message.reply.grounded === false
                        ? (lang === 'zh' ? 'AI 回答 · 数据库未收录' : 'AI answer · not in database')
                        : (lang === 'zh' ? 'AI 整理 · 基于数据库' : 'AI summary · database grounded'))
                      : (lang === 'zh' ? '数据库记录' : 'Database records')}</span>
                    <p>{message.reply.answer.split(/\*\*([^*]+)\*\*/g).map((part, i) => (i % 2 ? <strong key={i}>{part}</strong> : part))}</p>
                    {message.reply.references.length > 0 && (
                      <div className="database-assistant-references">
                        {message.reply.references.map((reference) => (
                          <button
                            type="button"
                            key={reference.kind + reference.id}
                            onClick={() => reference.kind === 'enzyme' ? onOpenEnzyme(reference.id) : onOpenCompound(reference.id)}
                          >
                            <span>{reference.label}<small>
                              {reference.kind === 'enzyme' ? (lang === 'zh' ? '酶' : 'Enzyme') : (lang === 'zh' ? '化合物' : 'Compound')} · {reference.id}
                            </small></span>
                            <ChevronRight size={16} />
                          </button>
                        ))}
                      </div>
                    )}
                    {message.reply.searchQuery && (
                      <button className="database-assistant-search" type="button" onClick={() => onSearch(message.reply!.searchQuery)}>
                        {lang === 'zh' ? '在检索页查看完整结果' : 'View full search results'} <ArrowRight size={14} />
                      </button>
                    )}
                    {message.reply.pathway && (
                      <button className="database-assistant-search" type="button" onClick={() => onOpenPathway(message.reply!.pathway!.start, message.reply!.pathway!.end)}>
                        {lang === 'zh' ? '在图谱中查看通路' : 'View pathway in graph'} <ArrowRight size={14} />
                      </button>
                    )}
                  </div>
                )}
                {message.error && <p className="database-assistant-error">{lang === 'zh' ? '查询失败，请稍后重试。' : 'Search failed. Please retry.'} <small>{translate(lang, message.error)}</small></p>}
              </div>
            ))}
            {busy && <p className="database-assistant-loading"><NodeLinkSpin size="xs" />{lang === 'zh' ? '正在查询数据库…' : 'Searching database…'}</p>}
          </div>
          <form className="database-assistant-form" onSubmit={(event) => { event.preventDefault(); void ask(draft) }}>
            <textarea
              ref={inputRef}
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== 'Enter' || !event.ctrlKey || event.nativeEvent.isComposing || event.keyCode === 229) return
                event.preventDefault()
                if (!event.repeat) void ask(draft)
              }}
              placeholder={lang === 'zh' ? '询问酶、反应或化合物…' : 'Ask about enzymes, reactions or compounds…'}
              aria-label={lang === 'zh' ? '输入数据库问题' : 'Enter a database question'}
              rows={2}
              maxLength={500}
            />
            <small>Ctrl + Enter</small>
            <button type="submit" disabled={busy || draft.trim().length < 2} title="Ctrl+Enter" aria-keyshortcuts="Control+Enter">
              <Send size={16} aria-hidden="true" />{lang === 'zh' ? '发送' : 'Send'}
            </button>
          </form>
        </section>
      )}
      {!open && <AssistantTrigger onOpen={() => setOpen(true)} />}
    </div>,
    document.body,
  )
}
