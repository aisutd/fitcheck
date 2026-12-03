const { defineConfig, devices } = require('@playwright/test');
// BASE_URL points the tests at another server (for example the staging gateway on 8097); otherwise dist-web is served on 8081.
const baseURL = process.env.BASE_URL || 'http://127.0.0.1:8081';
module.exports = defineConfig({
 testDir: './tests', timeout: 45000, fullyParallel: false,
 use: { baseURL, launchOptions: process.env.CHROME_PATH ? { executablePath: process.env.CHROME_PATH } : {}, screenshot: 'only-on-failure' },
 projects: [{ name: 'desktop', use: { ...devices['Desktop Chrome'] } }, { name: 'mobile', use: { ...devices['iPhone 13'], defaultBrowserType: 'chromium' } }],
 ...(process.env.BASE_URL ? {} : { webServer: { command: 'node scripts/serve-web.cjs', url: 'http://127.0.0.1:8081', reuseExistingServer: !process.env.CI } }),
});
