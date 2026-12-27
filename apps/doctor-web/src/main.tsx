import { createRoot } from 'react-dom/client'
import { Shell, useHash } from '@navikont/web-ui'
import '@navikont/web-ui/styles.css'
import { Patients, Queue } from './lists.tsx'
import { PatientFile } from './file.tsx'

function App() {
  const [section, id, tab] = (useHash() || 'kontroller').split('/')
  return section === 'hastalar' ? (id ? <PatientFile key={id} episodeId={id} checkpointId={tab ?? null} /> : <Patients />) : <Queue />
}
createRoot(document.getElementById('root')!).render(<Shell surface="Doktor" role="CLINICIAN" nav={[['kontroller', 'Kontroller'], ['hastalar', 'Hastalar']]}><App /></Shell>)
