import { useState } from 'react'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { useLang, useT } from '../lib/i18n'

/** Page only the rendered rows. Actions over the whole selection keep using the source list. */
export function useLocalPagination(total: number) {
  const [pageSize, setPageSize] = useState(100)
  const [requested, setPage] = useState(1)
  const page = Math.min(requested, Math.max(1, Math.ceil(total / pageSize)))
  if (page !== requested) setPage(page)
  const offset = (page - 1) * pageSize
  const onSize = (size: number) => {
    if (size === pageSize) return
    setPageSize(size)
    setPage(1)
  }
  return { page, pageSize, total, offset, onPage: setPage, onSize }
}

function pageNumbers(page: number, last: number) {
  const middle = Math.max(2, Math.min(page, last - 1))
  const numbers = new Set([1, middle - 1, middle, middle + 1, last])
  const result: (number | string)[] = []
  let previous = 0
  for (const n of numbers) {
    if (n > last || n <= previous) continue
    if (n - previous === 2) result.push(previous + 1)
    else if (n - previous > 2) result.push('gap-' + n)
    result.push(n)
    previous = n
  }
  return result
}

export function ResultPagination({ page, pageSize, total, busy = false, onPage, onSize }: {
  page: number
  pageSize: number
  total: number
  busy?: boolean
  onPage: (page: number) => void
  onSize: (size: number) => void
}) {
  const t = useT()
  const zh = useLang().lang === 'zh'
  const last = Math.max(1, Math.ceil(total / pageSize))
  const start = total ? (page - 1) * pageSize + 1 : 0
  const end = Math.min(total, page * pageSize)
  return (
    <nav className="search-pagination" aria-label={t('Result pages')} aria-busy={busy}>
      <div className="search-page-info">
        <span aria-live="polite">{start}–{end} / {total}</span>
        <label>
          {zh ? '每页' : 'Per page'}
          <input
            key={pageSize}
            aria-label={t('Rows per page')}
            type="number" min={1} max={500} step={1} inputMode="numeric"
            defaultValue={pageSize} disabled={busy}
            onFocus={event => event.currentTarget.select()}
            onKeyDown={event => {
              if (event.key === 'Escape') event.currentTarget.value = String(pageSize)
              if (event.key === 'Enter' || event.key === 'Escape') event.currentTarget.blur()
            }}
            onBlur={event => {
              const field = event.currentTarget
              if (field.value && field.validity.valid) onSize(field.valueAsNumber)
              else field.value = String(pageSize)
            }}
          />
          {zh && '条'}
        </label>
      </div>
      <div className="search-page-numbers">
        <button type="button" disabled={busy || page <= 1} onClick={() => onPage(page - 1)} aria-label={t('Previous page')}>
          <ChevronLeft size={16} />
        </button>
        {pageNumbers(page, last).map(n => typeof n === 'string'
          ? <span key={n} aria-hidden="true">…</span>
          : <button type="button" key={n} disabled={busy || !total} aria-label={t('Page {page}', { page: n })}
              aria-current={page === n ? 'page' : undefined} onClick={() => onPage(n)}>{n}</button>
        )}
        <button type="button" disabled={busy || page >= last} onClick={() => onPage(page + 1)} aria-label={t('Next page')}>
          <ChevronRight size={16} />
        </button>
      </div>
    </nav>
  )
}
