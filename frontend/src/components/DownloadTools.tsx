import { useEffect, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Bookmark, Check, Download, History, ListPlus, Save, Trash2, X } from 'lucide-react'
import type { DownloadRequest } from '../api'
import type { Entity } from '../types'
import { isRecord, isString, isStringArray, readCache, writeCache } from '../lib/browserCache'
import { historyChanged, historyIsTemporary, historyLimit, readDownloads, readExportQueue, saveDownloads, type DownloadEntry } from '../lib/downloadHistory'
import { useLang, useT } from '../lib/i18n'
import { fileNameFromUrl, saveFile } from '../lib/saveFile'
import { useFeedback } from './OperationFeedback'

function DownloadDialog({ title, close, children }: {
  title: string
  close: () => void
  children: ReactNode
}) {
  const t = useT()
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog ref={ref} className="download-dialog" aria-label={title} onCancel={close}
      onClick={event => { if (event.target === event.currentTarget) close() }}>
      <div className="download-dialog-body">
        <header>
          <strong>{title}</strong>
          <button type="button" aria-label={t('Close')} onClick={close}><X size={17} /></button>
        </header>
        {children}
      </div>
    </dialog>
  )
}

type ConfirmRequest = {
  title: string
  message: string
  confirmLabel: string
  /** 撤不回来的操作：确认键转警示色，焦点留在「取消」上，免得回车误删。 */
  irreversible?: boolean
  onConfirm: () => void
}

/** In-app replacement for `window.confirm`: the browser dialog cannot follow the
 *  theme, and it stacks above these panels with no way to style it. Nested inside
 *  an open `DownloadDialog`, so Escape and the backdrop only dismiss this layer. */
function ConfirmDialog({ request, close }: { request: ConfirmRequest; close: () => void }) {
  const t = useT()
  const ref = useRef<HTMLDialogElement>(null)
  const cancelRef = useRef<HTMLButtonElement>(null)
  const confirmRef = useRef<HTMLButtonElement>(null)
  const { irreversible } = request
  useEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    // showModal 只会把焦点丢给第一个可聚焦元素，所以自己决定落点：
    // 撤不回来的操作停在「取消」上，回车不会顺手删掉数据。
    ;(irreversible ? cancelRef : confirmRef).current?.focus()
    return () => dialog.close()
  }, [irreversible])
  return (
    <dialog ref={ref} className="download-dialog download-confirm" aria-label={request.title} onCancel={close}
      onClick={event => { if (event.target === event.currentTarget) close() }}>
      <div className="download-dialog-body">
        <div className="download-confirm-head">
          <span className="download-confirm-icon"><AlertTriangle size={18} /></span>
          <div>
            <strong>{request.title}</strong>
            <p>{request.message}</p>
          </div>
        </div>
        <div className="download-confirm-actions">
          <button type="button" ref={cancelRef} onClick={close}>{t('Cancel')}</button>
          <button type="button" ref={confirmRef} className={`download-primary${irreversible ? ' is-danger' : ''}`}
            onClick={() => { request.onConfirm(); close() }}>{request.confirmLabel}</button>
        </div>
      </div>
    </dialog>
  )
}

type Template = Pick<DownloadRequest, 'format' | 'fields'> & { name: string }

function validTemplates(value: unknown): value is Template[] {
  return Array.isArray(value) && value.every(item => isRecord(item)
    && isString(item.name) && item.name.trim() && isString(item.format)
    && isStringArray(item.fields) && item.fields.length > 0)
}

function readTemplates(type: DownloadRequest['downloadType']) {
  return readCache<Template[]>('downloadTemplates.' + type, [], validTemplates)
}

// The order of the selected keys is the order of columns in the file.
function matchTemplate(templates: Template[], format: string, fields: string[]) {
  return templates.find(item => item.format === format && item.fields.length === fields.length
    && item.fields.every((key, index) => key === fields[index]))
}

export function exportTemplateName({ downloadType, format, fields }: DownloadRequest) {
  return matchTemplate(readTemplates(downloadType), format, fields)?.name
}

export function ExportTemplates({ type, format, fields, labels, supported, onSelect }: {
  type: DownloadRequest['downloadType']
  format: string
  fields: string[]
  labels: Map<string, string>
  supported: (preset: Template) => boolean
  onSelect: (preset: Template) => void
}) {
  const t = useT()
  const notify = useFeedback()
  const key = 'downloadTemplates.' + type
  const [templates, setTemplates] = useState(() => readTemplates(type))
  const selected = matchTemplate(templates, format, fields)?.name
  useEffect(() => {
    const refresh = () => setTemplates(readTemplates(type))
    window.addEventListener('storage', refresh)
    return () => window.removeEventListener('storage', refresh)
  }, [type])
  const [storageError, setStorageError] = useState(false)
  const updateTemplates = (next: Template[]) => {
    const saved = writeCache(key, next)
    setStorageError(!saved)
    if (saved) setTemplates(next)
    return saved
  }
  const [mode, setMode] = useState<'save' | 'apply' | Template | null>(null)
  const [pendingConfirm, setPendingConfirm] = useState<ConfirmRequest | null>(null)
  const editing = typeof mode === 'object' ? mode : null
  const open = (next: 'save' | 'apply' | Template) => {
    setTemplates(readTemplates(type))
    setDraft(typeof next === 'object' ? next.name : '')
    setStorageError(false)
    setMode(next)
  }
  const [draft, setDraft] = useState('')
  const name = draft.trim()
  const nameTaken = templates.some(item => item.name === name && item.name !== editing?.name)
  const canSubmit = !!name && (editing ? name !== editing.name && !nameTaken : !!format && !!fields.length && !selected)
  const fieldList = (keys: string[]) => keys.map(key => t(labels.get(key) ?? key)).join(' · ')
  const title = editing ? t('Rename template') : mode === 'save' ? t('Save template')
    : t(type === 'enzyme' ? 'Enzyme export templates' : 'Pathway export templates')

  const submit = () => {
    if (!canSubmit) return
    const current = readTemplates(type)
    setTemplates(current)
    if (editing) {
      if (current.some(item => item.name === name)) return
      const renamed = current.map(item => item.name === editing.name ? { ...item, name } : item)
      if (updateTemplates(renamed)) setMode('apply')
      return
    }
    if (matchTemplate(current, format, fields)) return
    const preset = { name, format, fields: [...fields] }
    if (!updateTemplates([preset, ...current.filter(item => item.name !== name)])) return
    setMode(null)
    notify({ message: 'Saved template “{name}”', params: { name } })
  }

  return (
    <>
      {selected && <span className="download-template-selected" title={selected}><Check size={14} />{selected}</span>}
      <div className="download-template-buttons">
        <button className="download-template-trigger" type="button" aria-haspopup="dialog" onClick={() => open('save')}
          disabled={!!selected || !format || !fields.length}
          title={selected ? t('Already saved as “{name}”', { name: selected }) : undefined}>
          <Save size={15} />{t('Save template')}
        </button>
        <button className="download-template-trigger" type="button" aria-haspopup="dialog" onClick={() => open('apply')}>
          <Bookmark size={15} />{t('Use template')}
        </button>
      </div>
      {mode && (
        <DownloadDialog title={title} close={() => setMode(null)}>
          {storageError && <p role="alert">{t('Could not save changes. Check browser storage and try again.')}</p>}
          {mode !== 'apply' ? <form onSubmit={event => {
            event.preventDefault()
            submit()
          }}>
            <label htmlFor="export-template-name">{t(editing ? 'New template name' : 'Save current settings as a template')}</label>
            <p><b>{(editing?.format ?? format).toUpperCase()}</b> · {fieldList(editing?.fields ?? fields)}</p>
            <div className="download-template-form">
              <input id="export-template-name" value={draft} maxLength={60} placeholder={t('Template name')} autoFocus
                onChange={event => setDraft(event.target.value)} />
              {editing && <button type="button" onClick={() => open('apply')}>{t('Cancel')}</button>}
              <button className="download-primary" disabled={!canSubmit}>
                {t(!editing && nameTaken ? 'Replace template' : 'Save')}
              </button>
            </div>
            {editing && nameTaken && <p role="alert">{t('A template already uses this name.')}</p>}
            {!editing && selected && <small>{t('Already saved as “{name}”', { name: selected })}</small>}
            {!editing && nameTaken && <small>{t('Saving will replace the template with this name.')}</small>}
          </form> : <>
          <div className="download-dialog-heading">
            <b>{t('My templates')} ({templates.length})</b>
            <small>{t('Saved in this browser')}</small>
          </div>
          <div className="download-tool-list">
            {!templates.length && <p>{t('No templates yet.')}</p>}
            {templates.map(item => {
              const available = supported(item)
              return (
                <article key={item.name}>
                  <div>
                    <strong>{item.name} {selected === item.name && <Check size={15} />}</strong>
                    <p><b>{item.format.toUpperCase()}</b> · {fieldList(item.fields)}</p>
                    {!available && <small>{t('This format or a saved field is unavailable.')}</small>}
                  </div>
                  <div className="download-tool-actions">
                    <button type="button" disabled={!available}
                      onClick={() => { onSelect(item); setMode(null) }}>{t('Apply')}</button>
                    <button type="button" onClick={() => open(item)}>{t('Rename')}</button>
                    <button type="button" aria-label={t('Delete template “{name}”', { name: item.name })}
                      onClick={() => setPendingConfirm({
                        title: t('Delete template “{name}”', { name: item.name }),
                        // 正文放这套模板到底存了什么，比把标题再问一遍有用。
                        message: `${item.format.toUpperCase()} · ${fieldList(item.fields)}`,
                        confirmLabel: t('Delete'),
                        irreversible: true,
                        onConfirm: () => { updateTemplates(templates.filter(other => other.name !== item.name)) },
                      })}><Trash2 size={15} /></button>
                  </div>
                </article>
              )
            })}
          </div>
          </>}
        </DownloadDialog>
      )}
      {pendingConfirm && <ConfirmDialog request={pendingConfirm} close={() => setPendingConfirm(null)} />}
    </>
  )
}

export function DownloadHistory({ describeStats, queueCount, onRestore }: {
  describeStats: (stats: Record<string, number>, tab: 'enzymes' | 'pathways', zh: boolean) => string
  queueCount: number
  onRestore: (entries: Entity[], mode: 'replace' | 'add', type: DownloadEntry['downloadType']) => void
}) {
  const t = useT()
  const { lang } = useLang()
  const [open, setOpen] = useState(false)
  const [entries, setEntries] = useState(readDownloads)
  const [checking, setChecking] = useState('')
  const [restoring, setRestoring] = useState(false)
  const busy = !!checking || restoring
  const [error, setError] = useState('')
  const [pendingConfirm, setPendingConfirm] = useState<ConfirmRequest | null>(null)
  useEffect(() => {
    const refresh = () => setEntries(readDownloads())
    window.addEventListener(historyChanged, refresh)
    window.addEventListener('storage', refresh)
    return () => {
      window.removeEventListener(historyChanged, refresh)
      window.removeEventListener('storage', refresh)
    }
  }, [])

  async function runRestore(entry: DownloadEntry, mode: 'replace' | 'add') {
    setRestoring(true)
    setError('')
    try {
      const items = await readExportQueue(entry)
      onRestore(items, mode, entry.downloadType)
      setOpen(false)
    } catch {
      setError('The saved queue is unavailable. Your current queue has not changed.')
    } finally {
      setRestoring(false)
    }
  }

  function restore(entry: DownloadEntry, mode: 'replace' | 'add') {
    // 覆盖会挤掉清单里现有的每一条，所以先问一句；这一步本身可以撤销。
    if (mode === 'replace' && queueCount) {
      setPendingConfirm({
        title: t('Replace download queue'),
        message: t(
          'Replace all {count} items in the enzyme and pathway queues with the {size} items from this export?',
          { count: queueCount, size: entry.queueSize! },
        ),
        confirmLabel: t('Replace queue'),
        onConfirm: () => { void runRestore(entry, mode) },
      })
      return
    }
    void runRestore(entry, mode)
  }

  async function downloadAgain(url: string) {
    setChecking(url)
    setError('')
    try {
      const response = await fetch(url, { method: 'HEAD', cache: 'no-store' })
      if (response.ok) saveFile(url, fileNameFromUrl(url))
      else setError(response.status === 404 ? 'The file has expired. Please export it again.' : 'Download failed')
    } catch {
      setError('Download failed')
    } finally {
      setChecking('')
    }
  }

  return (
    <>
      <button className="downloads-history" type="button" aria-haspopup="dialog"
        onClick={() => { setError(''); setOpen(true) }}>
        <History size={15} />{t('Download history')}
      </button>
      {open && (
        <DownloadDialog title={t('Download history')} close={() => setOpen(false)}>
          <div className="download-dialog-heading">
            <small>{historyIsTemporary() ? t('Storage unavailable. History changes will be lost on reload.')
              : t('Last {count} exports in this browser', { count: historyLimit })}</small>
            {!!entries.length && <button type="button" disabled={busy} onClick={() => setPendingConfirm({
              title: t('Clear history'),
              message: t('Clear download history? Your files will be kept.'),
              confirmLabel: t('Clear history'),
              irreversible: true,
              onConfirm: () => { setError(''); saveDownloads([]) },
            })}>{t('Clear history')}</button>}
          </div>
          {error && <p role="alert">{t(error)}</p>}
          <div className="download-tool-list download-history-list">
            {!entries.length && <p>{t('No downloads yet.')}</p>}
            {entries.map(entry => {
              const { fileUrl, downloadType, createdAt, stats, templateName, queueSize } = entry
              const file = fileNameFromUrl(fileUrl)
              const enzyme = downloadType === 'enzyme'
              return (
                <article key={fileUrl}>
                  <div>
                    <strong>{file}</strong>
                    <p>{t(enzyme ? 'Enzymes' : 'Pathways')} · {describeStats(stats, enzyme ? 'enzymes' : 'pathways', lang === 'zh')}</p>
                    <small>{new Date(createdAt).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en')}
                      {templateName && ' · ' + templateName}</small>
                    {!queueSize && <small>{t('No queue was saved for this export.')}</small>}
                  </div>
                  <div className="download-tool-actions">
                    {!!queueSize && <>
                      <button type="button" disabled={busy} onClick={() => restore(entry, 'add')}>
                        <ListPlus size={16} />{t('Add to download queue')}
                      </button>
                      <button type="button" disabled={busy} onClick={() => restore(entry, 'replace')}>
                        {t('Replace download queue')}
                      </button>
                    </>}
                    <button type="button" disabled={busy} onClick={() => downloadAgain(fileUrl)}>
                      <Download size={15} />{t(checking === fileUrl ? 'Checking…' : 'Download again')}
                    </button>
                    <button type="button" disabled={busy} aria-label={t('Remove {file} from history', { file })}
                      onClick={() => {
                        setError('')
                        saveDownloads(entries.filter(entry => entry.fileUrl !== fileUrl))
                      }}><Trash2 size={15} /></button>
                  </div>
                </article>
              )
            })}
          </div>
        </DownloadDialog>
      )}
      {pendingConfirm && <ConfirmDialog request={pendingConfirm} close={() => setPendingConfirm(null)} />}
    </>
  )
}
