import { defineConfig } from '@playwright/test'
import { WEBKIT_DEVICES, CHROMIUM_DEVICES, TOUCH_DESKTOP_DEVICES } from './tests/e2e/devices.mjs'

const PREVIEW_URL = process.env.PREVIEW_URL || 'https://localhost:4173'

export default defineConfig({
  testDir: './tests/e2e',
  timeout: 90000,
  // CI shards run one browser at a time: the 3.5s boot-overlay contract is a
  // wall-clock assertion, and a second concurrent WebKit instance on the
  // hosted runner can starve it enough to turn real-device headroom into a
  // false failure. Local runs keep two workers for iteration speed.
  workers: process.env.CI ? 1 : 2,
  // Absorbs browser-scheduler flakes (WebKit on the largest viewports races
  // the 3.5s overlay budget under parallel CPU contention); assertions are
  // unchanged — a retry still has to pass the same checks.
  retries: process.env.CI ? 2 : 1,
  reporter: [['list']],
  use: { baseURL: PREVIEW_URL, ignoreHTTPSErrors: true, trace: 'retain-on-failure' },
  webServer: process.env.PREVIEW_URL
    ? undefined
    : {
        // Firebase Hosting negotiates HTTP/2 + brotli; vite preview's
        // HTTP/1.1/raw-byte serving serializes the module graph into a
        // waterfall no production visitor ever sees.
        command: 'node shared/scripts/serve/preview-h2.mjs 4173',
        url: PREVIEW_URL,
        ignoreHTTPSErrors: true,
        reuseExistingServer: true,
        timeout: 120000,
      },
  projects: [
    ...Object.entries(WEBKIT_DEVICES).map(([name, use]) => ({
      name,
      use,
      testMatch: ['ios-webkit.spec.ts', 'cardstack-content.spec.ts', 'cardstack-parity.spec.ts'],
    })),
    ...Object.entries(CHROMIUM_DEVICES).map(([name, use]) => ({
      name,
      use,
      testMatch: [
        'android-chromium.spec.ts',
        'cardstack-content.spec.ts',
        'cardstack-parity.spec.ts',
      ],
    })),
    // Touch computers are neither iOS nor Android — parity-only scope.
    ...Object.entries(TOUCH_DESKTOP_DEVICES).map(([name, use]) => ({
      name,
      use,
      testMatch: ['cardstack-parity.spec.ts'],
    })),
  ],
})
