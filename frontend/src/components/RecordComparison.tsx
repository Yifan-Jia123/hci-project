import { useLayoutEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { useT } from '../lib/i18n'
import { displayRowKey, formatEValue, presentEcNumbers, type DisplayRow } from '../lib/searchRows'
import { reviewStatusLabel, sourceLabel } from '../lib/sourceLabels'
import '../styles/record-comparison.css'

type Field = [string, (row: DisplayRow) => string | number | null | undefined]

export function RecordComparison({ rows, onClose }: { rows: DisplayRow[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [differencesOnly, setDifferencesOnly] = useState(false)
  const t = useT()
  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  const fields: Field[] = [
    ['Enzyme name', row => row.primaryName],
    ['Organism', row => row.organismName],
    ['Gene name', row => row.geneName],
    ['EC', row => presentEcNumbers(row).sort().join(', ')],
    ['Reactions', row => row.reactionCount],
    ['References', row => row.evidenceCount],
    ['Data source', row => row.sourceTypes.map(source => t(sourceLabel(source))).sort().join(', ')],
    ['Review status', row => row.reviewStatus && t(reviewStatusLabel(row.reviewStatus))],
    ['DeepSolNet prediction score', row => row.deepSolnetScore?.toFixed(3)],
  ]
  if (rows.some(row => row.blastHit)) fields.push(
    ['E-value', row => row.blastHit && formatEValue(row.blastHit.eValue)],
    ['Identity', row => row.blastHit && row.blastHit.identity.toFixed(1) + '%'],
    ['Query coverage', row => row.blastHit && row.blastHit.queryCover.toFixed(1) + '%'],
    ['Alignment length', row => row.blastHit?.alignmentLength],
    ['Bit score', row => row.blastHit?.bitscore],
  )
  const visible = fields.map(([label, read]) => {
    const values = rows.map(row => String(read(row) ?? '').trim() || '—')
    return { label, values, different: new Set(values).size > 1 }
  }).filter(field => !differencesOnly || field.different)

  return (
    <dialog ref={dialog} className="record-comparison" aria-labelledby="comparison-title"
      onCancel={onClose} onClick={event => { if (event.target === event.currentTarget) onClose() }}>
      <header>
        <h2 id="comparison-title">{t('Compare records')} ({rows.length})</h2>
        <label>
          <input type="checkbox" checked={differencesOnly} onChange={event => setDifferencesOnly(event.target.checked)} />
          {t('Differences only')}
        </label>
        <button type="button" aria-label={t('Close')} onClick={onClose}><X size={18} /></button>
      </header>
      <div className="comparison-scroll" tabIndex={0}>
        <table>
          <thead>
            <tr>
              <th scope="col">{t('Field')}</th>
              {rows.map(row => (
                <th scope="col" key={displayRowKey(row)}>
                  {row.uniprotId || row.enzymeId}
                  {row.blastHit && <small> #{row.blastHit.rank} {row.blastHit.isoformId}</small>}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {visible.map(field => (
              <tr key={field.label} className={field.different ? 'is-different' : undefined}>
                <th scope="row">{t(field.label)}{field.different && <small>{t('Different')}</small>}</th>
                {field.values.map((value, index) => <td key={displayRowKey(rows[index])}>{value}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
        {!visible.length && <p role="status">{t('No differences in the displayed fields')}</p>}
      </div>
    </dialog>
  )
}
