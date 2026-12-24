import { useEffect, useRef, useState } from 'react'
import { useNarrowScreen } from '../lib/useNarrowScreen'
import { Check, ListPlus } from 'lucide-react'
import { useLang, useT } from '../lib/i18n'
import { organismLabel } from '../lib/chineseNames'
import { sourceLabel } from '../lib/sourceLabels'
import { displayRowKey, formatEValue, presentEcNumbers, type DisplayRow } from '../lib/searchRows'

export function SearchResultsTable({
  rows,
  blastMode,
  loading,
  highlightedKey,
  onHighlightRow,
  batchSelection,
  onToggleBatchRow,
  onTogglePageSelection,
  onOpenEnzyme,
  onQueueRow,
  isQueued,
}: {
  rows: DisplayRow[]
  blastMode: boolean
  loading: boolean
  highlightedKey: string | null
  onHighlightRow: (row: DisplayRow) => void
  batchSelection: Map<string, DisplayRow>
  onToggleBatchRow: (row: DisplayRow) => void
  onTogglePageSelection: () => void
  onOpenEnzyme: (enzymeId: string, references?: boolean) => void
  onQueueRow: (row: DisplayRow) => void
  isQueued: (id: string) => boolean
}) {
  const t = useT()
  const { lang } = useLang()
  const narrow = useNarrowScreen()
  const [allColumns, setAllColumns] = useState(false)
  const compact = narrow && !allColumns
  const selectAllRef = useRef<HTMLInputElement>(null)
  const allSelected = rows.length > 0 && rows.every((row) => batchSelection.has(displayRowKey(row)))
  const someSelected = rows.some((row) => batchSelection.has(displayRowKey(row)))

  useEffect(() => {
    if (selectAllRef.current) selectAllRef.current.indeterminate = someSelected && !allSelected
  }, [someSelected, allSelected])

  return (
    <div className={`search-results-table-shell ${loading ? 'is-stale' : ''}`} inert={loading}>
      <table className={`search-results-table${blastMode ? ' is-blast' : ''}${compact ? ' is-compact' : ''}`}>
        <colgroup>
          <col className="st-col-check" />
          {!compact && blastMode && <col className="st-col-rank" />}
          <col className="st-col-name" />
          {!compact && <>
            {blastMode && <col className="st-col-type" />}
            {blastMode && <col className="st-col-identity" />}
            {blastMode && <col className="st-col-coverage" />}
            {blastMode && <col className="st-col-evalue" />}
            {blastMode && <col className="st-col-bitscore" />}
            <col className="st-col-uniprot" />
            <col className="st-col-organism" />
            <col className="st-col-ec" />
            <col className="st-col-source" />
            <col className="st-col-reactions" />
          </>}
          <col className="st-col-actions" />
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className="st-check">
              <input
                ref={selectAllRef}
                type="checkbox"
                checked={allSelected}
                onChange={onTogglePageSelection}
                aria-label={t('Select all rows on this page')}
                title={t('Select all rows on this page')}
              />
            </th>
            {!compact && blastMode && <th scope="col" className="st-rank">{t('Rank')}</th>}
            <th scope="col" className="st-name">
              {t('Enzyme name')}{compact && (lang === 'zh' ? ' / 物种 / 编号' : ' / Organism / ID')}
            </th>
            {!compact && <>
              {blastMode && <th scope="col" className="st-type">{t('Type')}</th>}
              {blastMode && <th scope="col" className="st-num">{t('Identity')}</th>}
              {blastMode && <th scope="col" className="st-num">{t('Coverage')}</th>}
              {blastMode && <th scope="col" className="st-num">{t('E-value')}</th>}
              {blastMode && <th scope="col" className="st-num">{t('Bit score')}</th>}
              <th scope="col" className="st-uniprot">{t('UniProt entry')}</th>
              <th scope="col" className="st-organism">{t('Organism')}</th>
              <th scope="col" className="st-ec">{t('EC number')}</th>
              <th scope="col" className="st-source">{t('Data source')}</th>
              <th scope="col" className="st-num st-reactions">{t('Reactions')}</th>
            </>}
            <th scope="col" className="st-actions">
              {narrow ? (
                <button className="st-columns-toggle" type="button" onClick={() => setAllColumns(!allColumns)}>
                  {allColumns ? (lang === 'zh' ? '精简' : 'Compact') : (lang === 'zh' ? '全部列' : 'All cols')}
                </button>
              ) : t('Actions')}
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const key = displayRowKey(row)
            const highlighted = highlightedKey === key
            const batchSelected = batchSelection.has(key)
            const queued = isQueued(row.enzymeId)
            const ecs = presentEcNumbers(row)
            const hit = row.blastHit
            const subjectLabel = hit
              ? (hit.subjectType === 'isoform' ? `isoform ${hit.isoformId ?? ''}`.trim() : 'canonical')
              : ''
            const accession = row.uniprotId || row.enzymeId
            const organism = row.organismName ? organismLabel(row.organismName, lang) : t('Unknown organism')
            const sourceTitle = row.sourceTypes.map((source) => t(sourceLabel(source))).join(', ')
            return (
              <tr
                key={key}
                className={[
                  highlighted ? 'is-highlighted' : '',
                  batchSelected ? 'is-batch-selected' : '',
                  hit ? 'has-blast-hit' : '',
                ].filter(Boolean).join(' ')}
                aria-current={highlighted ? 'true' : undefined}
                onClick={(event) => {
                  if ((event.target as Element).closest('button, a, input, label')) return
                  onHighlightRow(row)
                }}
              >
                <td className="st-check">
                  <input
                    type="checkbox"
                    checked={batchSelected}
                    onChange={() => onToggleBatchRow(row)}
                    aria-label={t('Select row') + ' ' + accession}
                    title={t('Select row')}
                  />
                </td>
                {!compact && blastMode && (
                  <td className="st-rank">
                    {hit ? <strong>#{hit.rank}</strong> : '—'}
                  </td>
                )}
                <td className="st-name">
                  <button
                    type="button"
                    className="search-table-name-link"
                    title={row.primaryName}
                    onClick={() => onOpenEnzyme(row.enzymeId)}
                  >
                    {row.primaryName}
                  </button>
                  {compact && (
                    <div className="st-identity">
                      <span>{organism}</span>
                      <div className="search-table-source-tags">
                        <strong className="st-mono">{accession}</strong>
                        {row.sourceTypes.map(source => (
                          <span key={source} className={`search-table-source-tag ${source}`}>{t(sourceLabel(source))}</span>
                        ))}
                      </div>
                      {hit && <span>#{hit.rank} · {subjectLabel} · {t('Identity')} {hit.identity.toFixed(1)}% · E-value {formatEValue(hit.eValue)}</span>}
                    </div>
                  )}
                </td>
                {!compact && <>
                  {blastMode && (
                    <td className="st-type">
                      {hit ? (
                        <span
                          className={`blast-subject-tag ${hit.subjectType}`}
                          title={`${subjectLabel} · ${hit.subjectLength} aa`}
                        >
                          {subjectLabel}
                        </span>
                      ) : '—'}
                    </td>
                  )}
                  {blastMode && <td className="st-num st-mono">{hit ? `${hit.identity.toFixed(1)}%` : '—'}</td>}
                  {blastMode && <td className="st-num st-mono">{hit ? `${hit.queryCover.toFixed(1)}%` : '—'}</td>}
                  {blastMode && (
                    <td className="st-num st-mono" title={hit ? String(hit.eValue) : undefined}>
                      {hit ? formatEValue(hit.eValue) : '—'}
                    </td>
                  )}
                  {blastMode && <td className="st-num st-mono">{hit ? hit.bitscore.toFixed(1) : '—'}</td>}
                  <td className="st-uniprot">
                    <span className="st-mono" title={accession}>{accession}</span>
                  </td>
                  <td className="st-organism">
                    <span className="st-clamp-2" title={row.organismName || t('Unknown organism')}>
                      {organism}
                    </span>
                  </td>
                  <td className="st-ec">
                    {ecs.length > 0 ? (
                      <span className="search-table-ec-cell" title={ecs.join(', ')}>
                        {ecs.slice(0, 2).map((ec) => (
                          <span key={ec} className="search-table-ec-text">{ec}</span>
                        ))}
                        {ecs.length > 2 && <span className="search-table-ec-more">+{ecs.length - 2}</span>}
                      </span>
                    ) : (
                      <span className="search-table-ec-na">{t('Not annotated')}</span>
                    )}
                  </td>
                  <td className="st-source">
                    {row.sourceTypes.length > 0 ? (
                      <span className="search-table-source-tags" title={sourceTitle}>
                        {row.sourceTypes.slice(0, 2).map((source) => (
                          <span key={source} className={`search-table-source-tag ${source}`}>{t(sourceLabel(source))}</span>
                        ))}
                        {row.sourceTypes.length > 2 && (
                          <span className="search-table-source-more" title={sourceTitle}>+{row.sourceTypes.length - 2}</span>
                        )}
                      </span>
                    ) : '—'}
                  </td>
                  <td className="st-num st-reactions st-mono">{row.reactionCount}</td>
                </>}
                <td className="st-actions">
                  <button
                    type="button"
                    className={`search-table-row-queue ${queued ? 'checked' : ''}`}
                    aria-pressed={queued}
                    aria-label={t(queued ? 'Remove from download list' : 'Add to download list') + ' ' + accession}
                    onClick={() => onQueueRow(row)}
                    title={t(queued ? 'Remove from download list' : 'Add to download list')}
                  >
                    {queued ? <Check size={14} aria-hidden="true" /> : <ListPlus size={14} aria-hidden="true" />}
                    <span>{t(queued ? 'Queued' : 'Add to list')}</span>
                  </button>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
