import { defineConfig, devices } from '@playwright/test'

const PORT = 3100
const baseURL = process.env.E2E_BASE_URL ?? `http://127.0.0.1:${PORT}`

export default defineConfig({
  testDir: './tests/e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE }
      : undefined,
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: process.env.E2E_BASE_URL
    ? undefined
    : {
        command: 'pnpm e2e:setup && pnpm dev -H 127.0.0.1 -p 3100',
        url: baseURL,
        reuseExistingServer: false,
        timeout: 120_000,
        env: {
          PGLITE_DIR: '.data/e2e-pglite',
          // 注册验证邮件不真发，写到目录里由用例读回链接
          MAIL_CAPTURE_DIR: '.data/e2e-mail',
          SITE_URL: baseURL,
          SESSION_SECRET: 'e2e-only-secret-change-me-32-bytes',
          REGISTRATION_OPEN: '1',
          TRUST_PROXY: '1',
        },
      },
})
