import { createContext, useContext, useEffect, useState, type ReactNode } from 'react'
import { CircleCheck, Info, X } from 'lucide-react'
import { useT, type TranslationParams } from '../lib/i18n'

export type FeedbackNotice = {
  message: string
  params?: TranslationParams
  info?: boolean
  action?: { label: string; onClick: () => void }
}
const FeedbackContext = createContext<(notice: FeedbackNotice | null) => void>(() => {})

export function useFeedback() {
  return useContext(FeedbackContext)
}

export function OperationFeedback({ children }: { children: ReactNode }) {
  const t = useT()
  const [notice, notify] = useState<FeedbackNotice | null>(null)
  const [fading, setFading] = useState<FeedbackNotice | null>(null)
  useEffect(() => {
    setFading(null)
    if (!notice) return
    const displayMs = 2500
    const fade = window.setTimeout(() => setFading(notice), displayMs)
    const remove = window.setTimeout(() => notify(null), displayMs + 400)
    return () => {
      window.clearTimeout(fade)
      window.clearTimeout(remove)
    }
  }, [notice])

  return (
    <FeedbackContext.Provider value={notify}>
      {children}
      <div role="status" aria-atomic="true">
        {notice && (
          <div className={notice === fading ? 'operation-feedback is-fading' : 'operation-feedback'}>
            {notice.info ? <Info size={18} color="var(--cyan)" /> : <CircleCheck size={18} color="var(--teal)" />}
            <span>{t(notice.message, notice.params)}</span>
            {notice.action && (
              <button type="button" className="operation-feedback-action" onClick={notice.action.onClick}>
                {t(notice.action.label)}
              </button>
            )}
            <button type="button" aria-label={t('Close')} onClick={() => notify(null)}><X size={16} /></button>
          </div>
        )}
      </div>
    </FeedbackContext.Provider>
  )
}
