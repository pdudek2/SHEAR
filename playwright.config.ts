import { defineConfig, devices } from '@playwright/test'
import { config } from 'dotenv'
import { assertLocalQaEmulators } from './scripts/qaSafety'

process.env.E2E_BACKEND ??= 'emulator'
if (!['emulator', 'live'].includes(process.env.E2E_BACKEND)) {
  throw new Error('E2E_BACKEND must be emulator or explicitly live.')
}
const emulatorMode = process.env.E2E_BACKEND === 'emulator'
if (emulatorMode) assertLocalQaEmulators(process.env)
const cspMode = process.env.E2E_CSP === 'true'
const storageStatePath = emulatorMode
  ? 'tests/e2e/.auth/emulator-user.json'
  : 'tests/e2e/.auth/user.json'
const webServerUrl = cspMode
  ? 'http://127.0.0.1:5174'
  : emulatorMode
    ? 'http://localhost:5174'
    : 'http://localhost:5173'

if (!emulatorMode) {
  config({ path: '.env.test' })
}

const emulatorWebEnv = {
  E2E_BACKEND: 'emulator',
  VITE_FIREBASE_API_KEY: 'demo-api-key',
  VITE_FIREBASE_AUTH_DOMAIN: 'demo-ironlog.firebaseapp.com',
  VITE_FIREBASE_PROJECT_ID: 'demo-ironlog',
  VITE_FIREBASE_STORAGE_BUCKET: 'demo-ironlog.appspot.com',
  VITE_FIREBASE_MESSAGING_SENDER_ID: '123456789',
  VITE_FIREBASE_APP_ID: '1:123456789:web:demo',
  VITE_FIREBASE_USE_EMULATORS: 'true',
  // Defined and empty, so a key in .env.local can never reach e2e: the server has no shared Coach key here.
  OPENROUTER_API_KEY: '',
}

export default defineConfig({
  testDir: './tests/e2e',
  outputDir: cspMode ? 'test-results/csp' : 'test-results',
  testMatch: cspMode ? '**/csp.spec.ts' : '**/*.spec.ts',
  testIgnore: [
    ...(cspMode ? [] : ['**/csp.spec.ts']),
    // A screenshot capture script, not a test; run it with E2E_CAPTURE=true.
    ...(process.env.E2E_CAPTURE === 'true' ? [] : ['**/diagnostic-capture.spec.ts']),
    ...(emulatorMode ? [] : [
      '**/contrast.spec.ts',
      // Mocked AI suites require the emulator-only authenticated UID bridge.
      '**/ai-key-isolation.spec.ts',
      '**/chat.spec.ts',
      '**/workout-detail-mobile.spec.ts',
      // These suites prepare and clean up workouts directly in the local emulator.
      '**/home-workout-selection.spec.ts',
      '**/training-stabilization.spec.ts',
      '**/workout-lifecycle.spec.ts',
      '**/session-recovery.spec.ts',
      '**/cold-resume.spec.ts',
    ]),
  ],
  fullyParallel: false,
  retries: emulatorMode ? 0 : 1,
  workers: 1,
  reporter: [['html', { open: 'never' }], ['list']],

  use: {
    baseURL: webServerUrl,
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    // Emulator runs never retry, so traces are kept for every failure instead of the first retry.
    trace: 'retain-on-failure',
  },

  projects: [
    // Auth setup runs first, saves storage state for reuse
    {
      name: 'setup',
      testMatch: /global\.setup\.ts/,
    },
    // Desktop tests
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        storageState: storageStatePath,
      },
      dependencies: ['setup'],
    },
    // Mobile tests (Pixel 5 viewport)
    {
      name: 'mobile',
      use: {
        ...devices['Pixel 5'],
        storageState: storageStatePath,
      },
      dependencies: ['setup'],
    },
  ],

  webServer: [
    {
      command: 'npm run dev:api',
      port: 3000,
      reuseExistingServer: !emulatorMode && !process.env.CI,
      timeout: 30_000,
      env: emulatorMode ? emulatorWebEnv : undefined,
    },
    {
      command: cspMode
        ? 'npm run build && npm run preview -- --host 127.0.0.1 --port 5174'
        : emulatorMode
          ? 'npm run dev -- --port 5174'
          : 'npm run dev',
      url: webServerUrl,
      reuseExistingServer: !emulatorMode && !process.env.CI,
      timeout: 30_000,
      env: emulatorMode ? emulatorWebEnv : undefined,
    },
  ],
})
