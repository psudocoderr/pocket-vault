// Fills a throwaway browser profile with made-up data and refreshes docs/screenshots.
// Usage: npm run dev, then npm run screenshots [-- http://127.0.0.1:5173/]
import { chromium } from '@playwright/test'

const url = process.argv[2] ?? 'http://127.0.0.1:5173/'
const master = 'demo master password only'
const login = (name, username, password, folderId, totp) => ({ type: 1, name, folderId, login: { username, password, totp, uris: [{ uri: `https://${name.toLowerCase().replace(/ /g, '')}.example.test` }] } })
const data = {
  folders: ['Work', 'Finance', 'Shopping', 'Home', 'Personal'].map((name) => ({ id: name, name })),
  items: [
    login('GitHub', 'sam@example.test', 'v8#Tq2!mZr6^Lw9@', 'Work', 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ'), login('Work email', 'sam@example.test', 'Orbit-Velvet-Canyon-Maple-47', 'Work'),
    login('City Bank', 'sam.rivera', 'Kp4&nX9!sQ2^bV7@', 'Finance'), login('Online shop', 'sam@example.test', 'Rz6%hJ3!wD8^cM5@', 'Shopping'),
    login('Streaming', 'sam@example.test', 'Rz6%hJ3!wD8^cM5@', 'Home'), login('Old forum', 'sam_r', 'sunny42', 'Personal'),
    { type: 2, name: 'Wi-Fi details', folderId: 'Home', notes: 'Demo note' },
    { type: 3, name: 'Travel card', folderId: 'Finance', card: { cardholderName: 'Sam Rivera', number: '4111111111111111', expMonth: '4', expYear: '2030' } },
  ],
}
const browser = await chromium.launch(process.env.PW_CHROMIUM ? { executablePath: process.env.PW_CHROMIUM } : {})
try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, colorScheme: 'light' })
  page.setDefaultTimeout(10_000)
  page.on('pageerror', (error) => { console.error(error.message); process.exitCode = 1 })
  page.on('console', (message) => { if (message.type() === 'error') { console.error(message.text()); process.exitCode = 1 } })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const shot = async (name) => { await page.waitForTimeout(250); await page.screenshot({ path: `docs/screenshots/${name}.png` }) }
  const dismiss = async () => { const close = page.locator('.notice button'); if (await close.count()) await close.click() }
  const open = (title) => page.locator('.record', { hasText: title }).locator('.record-main').click()

  await page.goto(url)
  await page.getByLabel('Master password', { exact: true }).fill(master)
  await page.getByLabel('Confirm master password').fill(master)
  await button('Create vault').click()
  await button('Settings').click()
  await page.getByLabel('Vault name').fill('Personal')
  await button('Save name').click()
  await page.locator('.vault-name', { hasText: 'Personal' }).waitFor()
  await page.getByLabel('Choose provider export').setInputFiles({ name: 'demo.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(data)) })
  await button(`Import ${data.items.length} items`).click()
  await page.locator('.record').nth(data.items.length - 1).waitFor(); await dismiss()
  await open('GitHub'); await page.locator('.detail').getByRole('button', { name: 'Show' }).click(); await shot('vault')
  await page.emulateMedia({ colorScheme: 'dark' }); await shot('vault-dark'); await page.emulateMedia({ colorScheme: 'light' })
  await button('Edit').click(); await shot('edit-login'); await button('Cancel').click()
  for (const name of ['Generator', 'Health', 'History', 'Settings']) { await button(name).click(); await shot(name.toLowerCase()) }
  await button('Vault').click(); await page.setViewportSize({ width: 390, height: 844 }); await shot('mobile')
  await open('GitHub'); await shot('mobile-detail')
  await page.setViewportSize({ width: 1280, height: 800 }); await button('Lock vault').click(); await shot('unlock')
} finally { await browser.close() }
