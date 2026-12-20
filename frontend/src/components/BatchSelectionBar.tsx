import { ListPlus } from 'lucide-react'
import { useT } from '../lib/i18n'

export function BatchSelectionBar({
  count,
  allPageSelected,
  pageEmpty,
  onTogglePage,
  onClear,
  onAdd,
  onCompare,
  feedback,
  onUndo,
}: {
  count: number
  allPageSelected: boolean
  pageEmpty: boolean
  onTogglePage: () => void
  onClear: () => void
  onAdd: () => void
  onCompare: () => void
  feedback: string | null
  onUndo?: () => void
}) {
  const t = useT()
  return (
    <div className="search-table-batch-bar" role="region" aria-label={t('Batch selection')}>
      <div className="search-table-batch-info">
        <span className="search-table-batch-count" aria-live="polite">
          {t('Selected {count}', { count })}
        </span>
        {feedback && <span className="search-table-batch-feedback" role="status">{feedback}</span>}
      </div>
      <div className="search-table-batch-actions">
        {onUndo && <button type="button" className="search-table-batch-undo" onClick={onUndo}>{t('Undo')}</button>}
        <button
          type="button"
          className="search-table-batch-page"
          aria-pressed={allPageSelected}
          disabled={pageEmpty}
          onClick={onTogglePage}
        >
          {allPageSelected ? t('Deselect current page') : t('Select current page')}
        </button>
        <button type="button" className="search-table-batch-clear" onClick={onClear}>
          {t('Clear selection')}
        </button>
        <button type="button" disabled={count < 2} onClick={onCompare}>{t('Compare records')}</button>
        <button type="button" className="search-table-batch-add" onClick={onAdd}>
          <ListPlus size={15} aria-hidden="true" />
          {t('Add selected to download list')}
        </button>
      </div>
    </div>
  )
}
