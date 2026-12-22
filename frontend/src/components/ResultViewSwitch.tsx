import { LayoutGrid, List, Network } from 'lucide-react'
import { useLang } from '../lib/i18n'
import { useWorkspace } from '../lib/workspace'

export type ResultView = 'cards' | 'table'

type Props = { view: 'graph'; onRecords: () => void } | { view: ResultView; onGraph: () => void }

export function ResultViewSwitch(props: Props) {
  const zh = useLang().lang === 'zh'
  const { update } = useWorkspace()
  const options = [
    ['graph', Network, zh ? '图谱' : 'Graph'],
    ['table', List, zh ? '列表' : 'List'],
    ['cards', LayoutGrid, zh ? '卡片' : 'Cards'],
  ] as const
  function switchTo(next: Props['view']) {
    if (next === props.view) return
    if (next === 'graph') {
      if (props.view !== 'graph') props.onGraph()
    } else {
      update({ resultView: next })
      if (props.view === 'graph') props.onRecords()
    }
  }
  return (
    <div className="home-result-modes search-result-view-switch" role="group" aria-label={zh ? '结果视图' : 'Result view'}>
      <div className="search-result-view-buttons">
        {options.map(([value, Icon, label]) => {
          const title = zh ? label + '视图' : label + ' view'
          return (
            <button key={value} type="button" className={props.view === value ? 'is-active' : ''}
              aria-pressed={props.view === value} aria-label={title} title={title} onClick={() => switchTo(value)}>
              <Icon size={14} aria-hidden="true" />
              <span>{label}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
