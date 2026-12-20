import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { WorkspaceProvider } from './lib/workspace'
import { OperationFeedback } from './components/OperationFeedback'
import { I18nProvider } from './lib/i18n'
import './styles.css'
import './styles/atlas-header.css'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <I18nProvider>
      <OperationFeedback><WorkspaceProvider><App /></WorkspaceProvider></OperationFeedback>
    </I18nProvider>
  </StrictMode>,
)
