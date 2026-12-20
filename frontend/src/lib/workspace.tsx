import { createContext, useContext, type ReactNode } from 'react'
import { isRecord, readCache, useCachedState } from './browserCache'
import type { ResultView } from '../components/ResultViewSwitch'

export type Workspace = {
  nodeSize: number
  edgeThickness: number
  labelFontScale: number
  resultView: ResultView
  pageSize: number
}

export const defaults: Workspace = {
  nodeSize: 1.8, edgeThickness: 1, labelFontScale: 1, resultView: 'cards', pageSize: 100,
}

export const sliders = [
  { key: 'nodeSize', label: 'Node size', min: 0.7, max: 2.8 },
  { key: 'edgeThickness', label: 'Edge thickness', min: 0.5, max: 2.4 },
  { key: 'labelFontScale', label: 'Label font size', min: 0.6, max: 2.6 },
] as const

function validSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 500
}

export function validWorkspace(value: unknown): value is Workspace {
  return isRecord(value) && validSize(value.pageSize)
    && (value.resultView === 'table' || value.resultView === 'cards')
    && sliders.every(({ key, min, max }) => {
      const number = value[key]
      return typeof number === 'number' && number >= min && number <= max
    })
}

const WorkspaceContext = createContext<{
  settings: Workspace
  update: (changes: Partial<Workspace>) => void
} | null>(null)

export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useCachedState('workspace.current', {
    ...defaults, pageSize: readCache('table.pageSize', defaults.pageSize, validSize),
  }, validWorkspace)
  const update = (changes: Partial<Workspace>) => setSettings(current => ({ ...current, ...changes }))
  return <WorkspaceContext.Provider value={{ settings, update }}>{children}</WorkspaceContext.Provider>
}

export function useWorkspace() {
  const workspace = useContext(WorkspaceContext)
  if (!workspace) throw new Error('WorkspaceProvider missing')
  return workspace
}
