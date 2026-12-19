import { ListPlus } from 'lucide-react'
import { useT } from '../lib/i18n'

export function BatchSelectionBar({
  count,
  allPageSelected,
  pageEmpty,
  onTogglePage,
  onClear,
  onAdd,
  feedback,
}: {
  count: number
  allPageSelected: boolean
  pageEmpty: boolean
  onTogglePage: () => void
  onClear: () => void
  onAdd: () => void
  feedback: string | null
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
        <button type="button" className="search-table-batch-add" onClick={onAdd}>
          <ListPlus size={15} aria-hidden="true" />
          {t('Add selected to download list')}
        </button>
      </div>
    </div>
  )
}
