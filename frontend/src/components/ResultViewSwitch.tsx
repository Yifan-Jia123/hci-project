import { LayoutGrid, Table2 } from 'lucide-react'
import { useT } from '../lib/i18n'

export type ResultView = 'cards' | 'table'

export function ResultViewSwitch({ view, onChange }: {
  view: ResultView
  onChange: (view: ResultView) => void
}) {
  const t = useT()
  return (
    <div className="search-result-view-switch" role="group" aria-label={t('List layout')}>
      <span className="search-result-view-label">{t('List layout')}</span>
      <div className="search-result-view-buttons">
        <button
          type="button"
          className={view === 'cards' ? 'is-active' : ''}
          aria-pressed={view === 'cards'}
          aria-label={t('Card view')}
          title={t('Card view')}
          onClick={() => onChange('cards')}
        >
          <LayoutGrid size={14} aria-hidden="true" />
          <span>{t('Cards')}</span>
        </button>
        <button
          type="button"
          className={view === 'table' ? 'is-active' : ''}
          aria-pressed={view === 'table'}
          aria-label={t('Table view')}
          title={t('Table view')}
          onClick={() => onChange('table')}
        >
          <Table2 size={14} aria-hidden="true" />
          <span>{t('Table')}</span>
        </button>
      </div>
    </div>
  )
}
