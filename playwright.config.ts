import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: './tests',
  fullyParallel: false,
  workers: 1,
  use: { baseURL: 'http://127.0.0.1:5186', trace: 'retain-on-failure' },
  webServer: [
    { command: 'npm run test:browser-server --prefix server', url: 'http://127.0.0.1:5187/api/health', reuseExistingServer: false, env: { NODE_ENV: 'test' } },
    { command: 'npm run dev --prefix client -- --host 127.0.0.1 --port 5186 --strictPort', url: 'http://127.0.0.1:5186', reuseExistingServer: false, env: { VITE_API_BASE_URL: 'http://127.0.0.1:5187' } },
  ],
})
