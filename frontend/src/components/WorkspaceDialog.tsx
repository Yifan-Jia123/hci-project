import { useState, type RefObject } from 'react'
import { isRecord, useCachedState } from '../lib/browserCache'
import { useLang, useT } from '../lib/i18n'
import { defaults, sliders, useWorkspace, validWorkspace, type Workspace } from '../lib/workspace'
import '../styles/workspace.css'

type Preset = { name: string; settings: Workspace }

export function WorkspaceDialog({ dialog }: { dialog: RefObject<HTMLDialogElement | null> }) {
  const { settings, update } = useWorkspace()
  const [presets, setPresets] = useCachedState<Preset[]>('workspace.presets', [], (value): value is Preset[] =>
    Array.isArray(value) && value.every(item => isRecord(item) && typeof item.name === 'string' && validWorkspace(item.settings)))
  const [name, setName] = useState('')
  const [deleting, setDeleting] = useState('')
  const [message, setMessage] = useState('')
  const zh = useLang().lang === 'zh'
  const translate = useT()
  const trimmed = name.trim()
  const duplicate = presets.some(preset => preset.name === trimmed)
  const apply = (next: Workspace, label: string) => {
    update(next)
    setDeleting('')
    setMessage(zh ? '已应用「' + label + '」' : 'Applied “' + label + '”')
  }
  return (
    <dialog ref={dialog} className="workspace-panel" aria-labelledby="workspace-title"
      onKeyDown={event => event.stopPropagation()}
      onClose={() => { setDeleting(''); setMessage(''); setName('') }}>
      <h2 id="workspace-title">{zh ? '个性化工作区' : 'Personal workspace'}</h2>
      <p>{zh ? '调整立即生效，自动保存在本浏览器。命名保存后可随时切换。' : 'Changes apply immediately in this browser. Save a named preset to switch back later.'}</p>
      <fieldset>
        <legend>{zh ? '星图' : 'Map'}</legend>
        {sliders.map(({ key, label, min, max }) => (
          <label key={key}>
            {translate(label)}
            <input type="range" min={min} max={max} step="0.05" value={settings[key]}
              onChange={event => { update({ [key]: event.target.valueAsNumber }); setMessage('') }} />
            <output>{settings[key].toFixed(2)}</output>
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend>{translate('Search library')}</legend>
        <label>{translate('List layout')}
          <select value={settings.resultView} onChange={event => {
            update({ resultView: event.target.value === 'cards' ? 'cards' : 'table' })
            setMessage('')
          }}>
            <option value="cards">{zh ? '卡片' : 'Cards'}</option>
            <option value="table">{translate('Table')}</option>
          </select>
        </label>
        <label>{zh ? '每页记录数' : 'Records per page'}
          <select value={settings.pageSize} onChange={event => { update({ pageSize: Number(event.target.value) }); setMessage('') }}>
            {[...new Set([10, 25, 50, 100, 200, 500, settings.pageSize])].sort((first, second) => first - second)
              .map(size => <option key={size}>{size}</option>)}
          </select>
        </label>
      </fieldset>
      <form onSubmit={event => {
        event.preventDefault()
        if (!trimmed || duplicate) return
        setPresets(current => [...current, { name: trimmed, settings }])
        setMessage(zh ? '已保存「' + trimmed + '」' : 'Saved “' + trimmed + '”')
        setName('')
      }}>
        <input aria-label={zh ? '方案名称' : 'Preset name'} placeholder={zh ? '方案名称' : 'Preset name'}
          maxLength={32} value={name} onChange={event => { setName(event.target.value); setMessage('') }} />
        <button disabled={!trimmed || duplicate}>{zh ? '保存方案' : 'Save preset'}</button>
      </form>
      <div role="status">{duplicate ? (zh ? '名称已存在，请换一个名称' : 'Choose a different name') : message}</div>
      {presets.map(preset => (
        <div className="workspace-preset" key={preset.name}>
          <span>{preset.name}</span>
          {deleting === preset.name ? <>
            <button onClick={() => setDeleting('')}>{translate('Cancel')}</button>
            <button onClick={() => {
              setPresets(current => current.filter(item => item !== preset))
              setDeleting('')
              setMessage(zh ? '方案已删除，当前设置保留' : 'Preset deleted. Current settings kept.')
            }}>{zh ? '确认删除' : 'Confirm delete'}</button>
          </> : <>
            <button onClick={() => apply(preset.settings, preset.name)}>{zh ? '应用' : 'Apply'}</button>
            <button onClick={() => setDeleting(preset.name)}>{zh ? '删除' : 'Delete'}</button>
          </>}
        </div>
      ))}
      <footer>
        <button onClick={() => apply(defaults, zh ? '默认设置' : 'Defaults')}>{zh ? '恢复默认' : 'Restore defaults'}</button>
        <button onClick={() => dialog.current?.close()}>{zh ? '完成' : 'Done'}</button>
      </footer>
    </dialog>
  )
}
