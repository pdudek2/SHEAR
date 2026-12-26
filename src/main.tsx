import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { MotionConfig } from 'framer-motion'
import { Toaster } from 'sonner'
import './index.css'
import './gallery.css'
import './session.css'
import './results.css'
import './coach.css'
import AppRouter from './router'
import { initAuthListener } from './lib/auth'
import { retireDeadFirestoreTab } from './lib/firestoreLease'

// Firestore starts with the first signed-in read.
void retireDeadFirestoreTab().finally(initAuthListener)

if (import.meta.env.VITE_FIREBASE_USE_EMULATORS === 'true') {
  void import('./lib/emulatorTestBridge').then(({ installEmulatorTestBridge }) => {
    installEmulatorTestBridge()
  })
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <MotionConfig reducedMotion="user">
      <AppRouter />
      <Toaster
        containerAriaLabel="Notifications"
        theme="dark"
        position="top-center"
        toastOptions={{
          style: {
            background: 'var(--card)',
            border: '1px solid var(--border)',
            color: 'var(--text-strong)',
            fontFamily: 'Instrument Sans, sans-serif',
          },
        }}
      />
    </MotionConfig>
  </StrictMode>,
)
