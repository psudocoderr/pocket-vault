import { expect, test, type Browser, type Page } from '@playwright/test'

const master = 'correct horse battery staple'
type Files = Record<string, string>
type Picker = { showDirectoryPicker: () => Promise<FileSystemDirectoryHandle> }

// The native folder picker can't be driven from a test, so "Sync folder" is pointed at a private in-browser folder.
const fakeFolderPicker = () => {
  (window as unknown as Picker).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('sync', { create: true })
}

async function device(browser: Browser) {
  const context = await browser.newContext()
  await context.addInitScript(fakeFolderPicker)
  const page = await context.newPage()
  page.on('dialog', (dialog) => dialog.accept())
  await page.goto('/')
  return page
}
async function createVault(page: Page) {
  await page.getByLabel('Master password', { exact: true }).fill(master)
  await page.getByLabel('Confirm master password').fill(master)
  await page.getByRole('button', { name: 'Create vault' }).click()
  await expect(page.getByRole('heading', { name: 'Your vault', exact: true })).toBeVisible()
}
async function unlock(page: Page, password = master) {
  await page.getByLabel('Master password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Unlock vault' }).click()
}
async function addLogin(page: Page, title: string, password: string) {
  const login = page.locator('.menu').getByRole('button', { name: 'Login' })
  if (!await login.isVisible()) await page.getByText('New item').click()
  await login.click()
  await page.getByLabel('Title').fill(title)
  await page.locator('.editor').getByLabel('Password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Save item' }).click()
  await expect(page.locator('.record', { hasText: title })).toBeVisible()
}
async function editItem(page: Page, title: string) {
  await page.locator('.record', { hasText: title }).locator('.record-main').click()
  await page.locator('.detail').getByRole('button', { name: 'Edit' }).click()
}
async function rename(page: Page, from: string, to: string) {
  await editItem(page, from)
  await page.getByLabel('Title').fill(to)
  await page.getByRole('button', { name: 'Save item' }).click()
  await expect(page.locator('.record', { hasText: to })).toBeVisible()
}
async function sync(page: Page) {
  const notice = page.locator('.notice')
  if (await notice.isVisible()) await notice.getByRole('button').click()
  await page.getByRole('button', { name: 'Sync folder' }).click()
  await expect(notice).toContainText('Synced with')
}
async function exportVault(page: Page) {
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Export encrypted backup' }).click()
  const path = await (await download).path()
  await page.getByRole('button', { name: 'Vault', exact: true }).click()
  return path
}
async function importVault(page: Page, file: string, password = master) {
  await page.locator('input[type=file]').setInputFiles(file)
  await page.getByLabel('Master password', { exact: true }).fill(password)
  await page.getByRole('button', { name: 'Import and unlock' }).click()
}

async function changePassword(page: Page, next: string) {
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByRole('button', { name: 'Change master password' }).click()
  await page.getByLabel('Current master password').fill(master)
  await page.getByLabel('New master password').fill(next)
  await page.getByLabel('Confirm new password').fill(next)
  await page.getByRole('button', { name: 'Change password', exact: true }).click()
  await expect(page.locator('.notice')).toContainText('Master password changed')
  await page.getByRole('button', { name: 'Vault', exact: true }).click()
}

const readFolder = (page: Page) => page.evaluate(async () => {
  const files: Record<string, string> = {}
  const walk = async (directory: FileSystemDirectoryHandle, prefix: string) => {
    for await (const entry of directory.values()) {
      if (entry.kind === 'file') files[prefix + entry.name] = await (await (entry as FileSystemFileHandle).getFile()).text()
      else await walk(entry as FileSystemDirectoryHandle, `${prefix}${entry.name}/`)
    }
  }
  await walk(await (window as unknown as Picker).showDirectoryPicker(), '')
  return files
})
const writeFolder = (page: Page, files: Files) => page.evaluate(async (entries) => {
  const root = await (window as unknown as Picker).showDirectoryPicker()
  for (const [path, text] of Object.entries(entries)) {
    const parts = path.split('/')
    let directory = root
    for (const part of parts.slice(0, -1)) directory = await directory.getDirectoryHandle(part, { create: true })
    const writer = await (await directory.getFileHandle(parts[parts.length - 1], { create: true })).createWritable()
    await writer.write(text); await writer.close()
  }
}, files)
const removeFile = (page: Page, path: string) => page.evaluate(async (target) => {
  const [directory, name] = target.split('/')
  const root = await (window as unknown as Picker).showDirectoryPicker()
  await (await root.getDirectoryHandle(directory)).removeEntry(name)
}, path)
/** Stands in for the cloud-drive client: copies one device's folder contents to the other. */
const cloud = async (from: Page, to: Page) => writeFolder(to, await readFolder(from))

test('imports a Bitwarden JSON export after preview and encrypts its items', async ({ browser }) => {
  const page = await device(browser)
  await createVault(page)
  await page.getByRole('button', { name: 'Import passwords' }).click()
  const exportData = {
    folders: [{ id: 'folder-work', name: 'Work' }],
    items: [
      { type: 1, name: 'Mail account', folderId: 'folder-work', notes: 'Primary inbox', login: { username: 'person@example.test', password: 'imported-password', uris: [{ uri: 'https://mail.example.test' }], totp: 'otpauth://totp/Mail?secret=JBSWY3DPEHPK3PXP' } },
      { type: 2, name: 'Recovery notes', notes: 'Keep these offline.' },
      { type: 4, name: 'Unsupported identity', identity: {} },
    ],
  }
  await page.getByLabel('Choose provider export').setInputFiles({
    name: 'bitwarden-export.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exportData)),
  })
  await expect(page.getByRole('heading', { name: 'Review Bitwarden JSON import' })).toBeVisible()
  await expect(page.getByText('2 items ready to import.')).toBeVisible()
  await expect(page.getByText('1 unsupported or empty row will be skipped.')).toBeVisible()
  await page.getByRole('button', { name: 'Import 2 items' }).click()
  await expect(page.locator('.record', { hasText: 'Mail account' })).toBeVisible()
  await expect(page.locator('.record', { hasText: 'Recovery notes' })).toBeVisible()
  await page.locator('.record', { hasText: 'Mail account' }).locator('.record-main').click()
  await expect(page.locator('.detail .totp-code strong')).toHaveText(/^\d{6}$/)

  const stored = await page.evaluate(() => new Promise<string>((resolve) => {
    const request = indexedDB.open('pocket-vault')
    request.onsuccess = () => {
      const all = request.result.transaction('revisions').objectStore('revisions').getAll()
      all.onsuccess = () => resolve(JSON.stringify(all.result))
    }
  }))
  expect(stored).not.toContain('imported-password')
  expect(stored).not.toContain('JBSWY3DPEHPK3PXP')
})

test('stores and generates an encrypted authenticator code for a login', async ({ browser }) => {
  const page = await device(browser)
  await createVault(page)
  await page.getByText('New item').click()
  await page.locator('.menu').getByRole('button', { name: 'Login' }).click()
  await page.getByLabel('Title').fill('Example account')
  await page.getByLabel('Authenticator setup key').fill('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
  await page.getByRole('button', { name: 'Save item' }).click()
  const code = page.locator('.detail .totp-code strong')
  await expect(code).toHaveText(/^\d{6}$/)
  await expect(page.locator('.detail .totp-code')).toContainText('s left')
  await expect(page.locator('.record strong', { hasText: 'Example account' })).toBeVisible()
  expect(await page.locator('.record').evaluate((card) => card.scrollWidth <= card.clientWidth)).toBe(true)

  const stored = await page.evaluate(() => new Promise<string>((resolve) => {
    const request = indexedDB.open('pocket-vault')
    request.onsuccess = () => {
      const all = request.result.transaction('revisions').objectStore('revisions').getAll()
      all.onsuccess = () => resolve(JSON.stringify(all.result))
    }
  }))
  expect(stored).not.toContain('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ')
})

test('creates a vault, rejects a wrong password, and stays encrypted across reloads', async ({ browser }) => {
  const page = await device(browser)
  await createVault(page)
  await addLogin(page, 'Email', 'hunter2-very-secret')
  await page.getByRole('button', { name: 'Lock vault' }).click()
  await expect(page.getByRole('heading', { name: 'Unlock your vault' })).toBeVisible()
  await unlock(page, 'definitely the wrong one')
  await expect(page.getByText('Incorrect master password')).toBeVisible()
  await page.reload()
  await unlock(page)
  await expect(page.locator('.record', { hasText: 'Email' })).toBeVisible()
  const stored = await page.evaluate(() => new Promise<string>((resolve) => {
    const request = indexedDB.open('pocket-vault')
    request.onsuccess = () => {
      const all = request.result.transaction('revisions').objectStore('revisions').getAll()
      all.onsuccess = () => resolve(JSON.stringify(all.result))
    }
  }))
  expect(stored).not.toContain('hunter2')
  expect(stored).not.toContain('Email')
})

test('edits, deletes, and restores a record from history', async ({ browser }) => {
  const page = await device(browser)
  await createVault(page)
  await addLogin(page, 'Bank', 'first-password')
  await rename(page, 'Bank', 'Bank (joint)')
  await editItem(page, 'Bank (joint)')
  await page.getByRole('button', { name: 'Delete item' }).click()
  await expect(page.locator('.record')).toHaveCount(0)
  await page.getByRole('button', { name: 'History' }).click()
  await expect(page.locator('.history li')).toHaveCount(3)
  await page.locator('.history li').nth(1).getByRole('button', { name: 'Restore this version' }).click()
  await page.getByRole('button', { name: 'Vault', exact: true }).click()
  await expect(page.locator('.record', { hasText: 'Bank (joint)' })).toBeVisible()
})

test('moves a vault to another device through encrypted export and import', async ({ browser }) => {
  const laptop = await device(browser)
  await createVault(laptop)
  await addLogin(laptop, 'Email', 'hunter2-very-secret')
  const file = await exportVault(laptop)
  const desktop = await device(browser)
  await importVault(desktop, file, 'not the right password')
  await expect(desktop.getByText('Incorrect master password')).toBeVisible()
  await importVault(desktop, file)
  await expect(desktop.locator('.record', { hasText: 'Email' })).toBeVisible()
})

test('locks automatically after five minutes of inactivity', async ({ browser }) => {
  const page = await device(browser)
  await page.clock.install()
  await createVault(page)
  await page.clock.fastForward('04:50')
  await expect(page.getByRole('heading', { name: 'Your vault', exact: true })).toBeVisible()
  await page.clock.fastForward('00:15')
  await expect(page.getByRole('heading', { name: 'Unlock your vault' })).toBeVisible()
})

test('surfaces a two-device edit conflict and syncs its resolution', async ({ browser }) => {
  const laptop = await device(browser)
  await createVault(laptop)
  await addLogin(laptop, 'Email', 'hunter2-very-secret')
  const desktop = await device(browser)
  await importVault(desktop, await exportVault(laptop))
  await expect(desktop.locator('.record', { hasText: 'Email' })).toBeVisible()

  await rename(laptop, 'Email', 'Email from laptop')
  await rename(desktop, 'Email', 'Email from desktop')
  await sync(laptop); await cloud(laptop, desktop)
  await sync(desktop); await cloud(desktop, laptop)
  await sync(laptop)

  for (const page of [laptop, desktop]) {
    await expect(page.getByRole('region', { name: 'Sync conflicts' })).toContainText('1 sync conflict to resolve')
    await expect(page.locator('.record')).toHaveCount(2)
  }
  await laptop.getByRole('button', { name: 'Keep version B' }).click()
  await expect(laptop.getByRole('region', { name: 'Sync conflicts' })).toHaveCount(0)
  await expect(laptop.locator('.record')).toHaveText([/Email from desktop/])

  await sync(laptop); await cloud(laptop, desktop); await sync(desktop)
  await expect(desktop.getByRole('region', { name: 'Sync conflicts' })).toHaveCount(0)
  await expect(desktop.locator('.record')).toHaveText([/Email from desktop/])
})

test('repairs a damaged or rolled-back sync folder from the local copy', async ({ browser }) => {
  const page = await device(browser)
  await createVault(page)
  await addLogin(page, 'Email', 'one')
  await addLogin(page, 'Bank', 'two')
  await sync(page)
  const healthy = await readFolder(page)
  const [truncated, deleted] = Object.keys(healthy).filter((path) => path.endsWith('.pvr'))
  await writeFolder(page, { 'vault.header.json': '{"magic":"pocket-va', [truncated]: healthy[truncated].slice(0, 40) })
  await removeFile(page, deleted)

  await sync(page)
  await expect(page.locator('.warning')).toContainText([/header in the sync folder was damaged/, /1 damaged revision file was repaired/, /1 revision from the last sync was missing/])
  expect(await readFolder(page)).toEqual(healthy)
  await expect(page.locator('.record')).toHaveCount(2)
})

test('ignores a newer sync-folder header it cannot verify', async ({ browser }) => {
  const page = await device(browser)
  await createVault(page)
  await sync(page)
  const healthy = await readFolder(page)
  const forged = { ...JSON.parse(healthy['vault.header.json']), updatedAt: '2099-01-01T00:00:00.000Z', wrappedVaultKey: 'AAAA.AAAA' }
  await writeFolder(page, { 'vault.header.json': JSON.stringify(forged) })
  await sync(page)
  await expect(page.locator('.warning')).toContainText('could not be verified')
  expect(await readFolder(page)).toEqual(healthy)
  await page.getByRole('button', { name: 'Lock vault' }).click()
  await unlock(page)
  await expect(page.getByRole('heading', { name: 'Your vault', exact: true })).toBeVisible()
})

test('syncs a master-password change to another device', async ({ browser }) => {
  const laptop = await device(browser)
  await createVault(laptop)
  const desktop = await device(browser)
  await importVault(desktop, await exportVault(laptop))
  await expect(desktop.getByRole('heading', { name: 'Your vault', exact: true })).toBeVisible()
  const next = 'a completely different phrase'
  await changePassword(laptop, next)
  await sync(laptop); await cloud(laptop, desktop); await sync(desktop)
  await expect(desktop.locator('.warning')).toHaveCount(0)
  await desktop.getByRole('button', { name: 'Lock vault' }).click()
  await unlock(desktop, next)
  await expect(desktop.getByRole('heading', { name: 'Your vault', exact: true })).toBeVisible()
})

test('keeps at least one generator character group selected', async ({ browser }) => {
  const page = await device(browser)
  await createVault(page)
  await page.getByRole('button', { name: 'Generator' }).click()
  for (const group of ['lowercase', 'uppercase', 'numbers']) await page.getByLabel(`Include ${group}`).uncheck()
  await expect(page.getByLabel('Include symbols')).toBeDisabled()
  await expect(page.locator('output')).toHaveText(/^[^A-Za-z0-9]{20}$/)
})

test('saves several comma-separated tags typed by hand', async ({ browser }) => {
  const page = await device(browser)
  await createVault(page)
  await page.getByText('New item').click()
  await page.locator('.menu').getByRole('button', { name: 'Login' }).click()
  await page.getByLabel('Title').fill('Email')
  await page.getByLabel('Tags').pressSequentially('work, personal')
  await page.getByRole('button', { name: 'Save item' }).click()
  await expect(page.locator('.record')).toContainText('work, personal')
})

test('closes an open item when the vault locks itself', async ({ browser }) => {
  const page = await device(browser)
  await page.clock.install()
  await createVault(page)
  await addLogin(page, 'Bank', 'first-password')
  await editItem(page, 'Bank')
  await expect(page.locator('.editor')).toBeVisible()
  await page.clock.fastForward('05:05')
  await unlock(page)
  await expect(page.locator('.record', { hasText: 'Bank' })).toBeVisible()
  await expect(page.locator('.editor')).toHaveCount(0)
})

test('clears a copied password once the window is focused again', async ({ browser }) => {
  const page = await device(browser)
  // A stand-in clipboard that, like the real one, refuses access while the window is not focused.
  await page.evaluate(() => {
    const fake = window as unknown as { clip: string; focused: boolean }
    fake.clip = ''; fake.focused = true
    document.hasFocus = () => fake.focused
    const guard = () => { if (!fake.focused) throw new DOMException('Document is not focused.', 'NotAllowedError') }
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (value: string) => { guard(); fake.clip = value }, readText: async () => { guard(); return fake.clip } } })
  })
  const clip = () => page.evaluate(() => (window as unknown as { clip: string }).clip)
  await page.clock.install()
  await createVault(page)
  await addLogin(page, 'Bank', 'first-password')
  await page.locator('.record').getByRole('button', { name: 'Copy' }).click()
  await expect.poll(clip).toBe('first-password')
  await page.evaluate(() => { (window as unknown as { focused: boolean }).focused = false })
  await page.clock.fastForward('00:31')
  expect(await clip()).toBe('first-password')
  await page.evaluate(() => { (window as unknown as { focused: boolean }).focused = true; window.dispatchEvent(new Event('focus')) })
  await expect.poll(clip).toBe('')
})

test('names a deleted item and points to the version to restore', async ({ browser }) => {
  const page = await device(browser)
  await createVault(page)
  await addLogin(page, 'Bank', 'first-password')
  await editItem(page, 'Bank')
  await page.getByRole('button', { name: 'Delete item' }).click()
  await page.getByRole('button', { name: 'History' }).click()
  const deletion = page.locator('.history li').first()
  await expect(deletion).toContainText('Deleted Bank')
  await expect(deletion).toContainText('restore an earlier version')
  await expect(deletion.getByRole('button')).toHaveCount(0)
})

test('switches back to the earlier vault after importing another', async ({ browser }) => {
  const other = await device(browser)
  await createVault(other)
  await addLogin(other, 'Other vault item', 'two')
  const file = await exportVault(other)
  const page = await device(browser)
  await createVault(page)
  await addLogin(page, 'First vault item', 'one')
  await page.getByRole('button', { name: 'Settings' }).click()
  await page.getByLabel('Vault name').fill('  Personal  ')
  await page.getByRole('button', { name: 'Save name' }).click()
  await expect(page.locator('.vault-name')).toContainText('Personal')
  await page.getByRole('button', { name: 'Vault', exact: true }).click()
  await page.getByRole('button', { name: 'Lock vault' }).click()
  await expect(page.getByLabel('Vault on this device')).toHaveCount(0)
  await importVault(page, file)
  await expect(page.locator('.record')).toHaveText([/Other vault item/])
  await page.getByRole('button', { name: 'Lock vault' }).click()
  const picker = page.getByLabel('Vault on this device')
  const current = await picker.inputValue()
  const values = await picker.locator('option').evaluateAll((options) => options.map((option) => (option as HTMLOptionElement).value))
  await expect(picker.locator('option', { hasText: /^Personal ·/ })).toHaveCount(1)
  await picker.selectOption(values.find((value) => value !== current)!)
  await unlock(page)
  await expect(page.locator('.record')).toHaveText([/First vault item/])
})

test('keeps import, sync, and export reachable on a small screen', async ({ browser }) => {
  const page = await device(browser)
  await createVault(page)
  await addLogin(page, 'Bank', 'first-password')
  await page.setViewportSize({ width: 375, height: 700 })
  for (const name of ['Sync folder', 'Lock vault']) await expect(page.getByRole('button', { name })).toBeInViewport({ ratio: 1 })
  await expect(page.locator('.detail')).toBeVisible()
  await page.getByRole('button', { name: 'All items' }).click()
  await expect(page.locator('.record', { hasText: 'Bank' })).toBeVisible()
  await expect(page.locator('.detail')).toHaveCount(0)
  for (const tab of ['Settings', 'Generator', 'Health', 'History', 'Vault']) {
    await page.getByRole('button', { name: tab, exact: true }).click()
    expect(await page.evaluate(() => document.documentElement.scrollWidth), tab).toBeLessThanOrEqual(375)
  }
  await page.getByRole('button', { name: 'Settings' }).click()
  for (const name of ['Import passwords', 'Export encrypted backup']) {
    await page.getByRole('button', { name }).scrollIntoViewIfNeeded()
    await expect(page.getByRole('button', { name })).toBeInViewport({ ratio: 1 })
  }
})

test('keeps the current master password when an older backup is imported', async ({ browser }) => {
  const page = await device(browser)
  await createVault(page)
  await addLogin(page, 'Bank', 'first-password')
  const backup = await exportVault(page)
  const next = 'a completely different phrase'
  await changePassword(page, next)
  await page.getByRole('button', { name: 'Lock vault' }).click()
  await importVault(page, backup)
  await expect(page.locator('.record', { hasText: 'Bank' })).toBeVisible()
  await expect(page.locator('.warning')).toContainText('current master password')
  await page.getByRole('button', { name: 'Lock vault' }).click()
  await unlock(page, next)
  await expect(page.locator('.record', { hasText: 'Bank' })).toBeVisible()
})

test('shows an error and keeps the editor open when saving or deleting fails', async ({ browser }) => {
  const page = await device(browser)
  await createVault(page)
  await addLogin(page, 'Bank', 'first-password')
  await editItem(page, 'Bank')
  await page.getByLabel('Title').fill('Bank edited')
  await page.evaluate(() => { IDBObjectStore.prototype.put = () => { throw new DOMException('Storage is full.', 'QuotaExceededError') } })
  for (const name of ['Save item', 'Delete item']) {
    await page.getByRole('button', { name }).click()
    await expect(page.locator('.editor .error')).toContainText('Storage is full')
    await expect(page.getByLabel('Title')).toHaveValue('Bank edited')
  }
})

test('never stores an unreadable revision when locked during a save', async ({ browser }) => {
  const page = await device(browser)
  await createVault(page)
  await addLogin(page, 'Bank', 'first-password')
  await editItem(page, 'Bank')
  await page.evaluate(() => {
    const button = (text: string) => [...document.querySelectorAll('button')].find((item) => item.textContent === text)!
    button('Save item').click(); button('Lock vault').click()
  })
  await unlock(page)
  await expect(page.locator('.record', { hasText: 'Bank' })).toBeVisible()
  await expect(page.locator('.warning')).toHaveCount(0)
})

test('leaves a newer header in the sync folder alone when locked during a sync', async ({ browser }) => {
  const laptop = await device(browser)
  await createVault(laptop)
  const desktop = await device(browser)
  await importVault(desktop, await exportVault(laptop))
  await expect(desktop.getByRole('heading', { name: 'Your vault', exact: true })).toBeVisible()
  const next = 'a completely different phrase'
  await changePassword(laptop, next)
  await sync(laptop); await cloud(laptop, desktop)
  // Hold the first folder read open so the lock lands in the middle of the sync.
  await desktop.evaluate(() => {
    const original = FileSystemFileHandle.prototype.getFile
    const hold = window as unknown as { reading?: boolean; release: () => void }
    const gate = new Promise<void>((resolve) => { hold.release = resolve })
    FileSystemFileHandle.prototype.getFile = async function () { hold.reading = true; await gate; return original.call(this) }
  })
  await desktop.getByRole('button', { name: 'Sync folder' }).click()
  await desktop.waitForFunction(() => (window as unknown as { reading?: boolean }).reading)
  await desktop.getByRole('button', { name: 'Lock vault' }).click()
  await desktop.evaluate(() => (window as unknown as { release: () => void }).release())
  await unlock(desktop)
  await sync(desktop)
  await desktop.getByRole('button', { name: 'Lock vault' }).click()
  await unlock(desktop, next)
  await expect(desktop.getByRole('heading', { name: 'Your vault', exact: true })).toBeVisible()
})

test('opens a generated password as a new login', async ({ browser }) => {
  const page = await device(browser)
  await createVault(page)
  await page.getByRole('button', { name: 'Generator' }).click()
  await page.getByRole('button', { name: 'Use in new login' }).click()
  await expect(page.getByRole('heading', { name: 'New login' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Delete item' })).toHaveCount(0)
  await page.getByLabel('Title').fill('Fresh account')
  await page.getByRole('button', { name: 'Save item' }).click()
  await expect(page.locator('.record')).toHaveText([/Fresh account/])
})

test('remembers the sync folder across reloads and can switch to another', async ({ browser }) => {
  const page = await device(browser)
  await createVault(page)
  await sync(page)
  await page.reload()
  await unlock(page)
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByText('This device syncs with sync.')).toBeVisible()
  await page.evaluate(() => { (window as unknown as Picker).showDirectoryPicker = async () => { throw new Error('The picker should not open.') } })
  await sync(page)
  await page.evaluate(() => { (window as unknown as Picker).showDirectoryPicker = async () => (await navigator.storage.getDirectory()).getDirectoryHandle('other', { create: true }) })
  await page.getByRole('button', { name: 'Choose another folder' }).click()
  await expect(page.getByText('This device syncs with other.')).toBeVisible()
  expect(Object.keys(await readFolder(page))).toContain('vault.header.json')
})

test('does not remember a folder that belongs to a different vault', async ({ browser }) => {
  const page = await device(browser)
  await createVault(page)
  const header = JSON.stringify({ ...JSON.parse(await page.evaluate(() => new Promise<string>((resolve) => {
    const request = indexedDB.open('pocket-vault')
    request.onsuccess = () => { const all = request.result.transaction('headers').objectStore('headers').getAll(); all.onsuccess = () => resolve(JSON.stringify(all.result[0])) }
  }))), vaultId: 'someone-else' })
  await writeFolder(page, { 'vault.header.json': header })
  await page.getByRole('button', { name: 'Sync folder' }).click()
  await expect(page.locator('.notice')).toContainText('belongs to a different vault')
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByText('No folder chosen on this device yet.')).toBeVisible()
})

test('recovers when the remembered folder is blocked or gone', async ({ browser }) => {
  const page = await device(browser)
  await createVault(page)
  await sync(page)
  await page.evaluate(() => {
    const handle = FileSystemHandle.prototype as unknown as { requestPermission: () => Promise<string>; original: () => Promise<string> }
    handle.original = handle.requestPermission; handle.requestPermission = async () => 'denied'
  })
  await page.getByRole('button', { name: 'Sync folder' }).click()
  await expect(page.locator('.notice')).toContainText('Allow access to “sync”')
  await page.evaluate(async () => {
    const handle = FileSystemHandle.prototype as unknown as { requestPermission: () => Promise<string>; original: () => Promise<string> }
    handle.requestPermission = handle.original
    await (await navigator.storage.getDirectory()).removeEntry('sync', { recursive: true })
  })
  await page.getByRole('button', { name: 'Sync folder' }).click()
  await expect(page.locator('.notice')).toContainText('could not be found')
  await sync(page)
  expect(Object.keys(await readFolder(page))).toContain('vault.header.json')
})

test('reminds about a backup only when the vault changed and the last export is old', async ({ browser }) => {
  const page = await device(browser)
  const start = new Date('2026-01-01T10:00:00Z').getTime()
  const day = 86_400_000
  await page.clock.install({ time: start })
  await createVault(page)
  await addLogin(page, 'Email', 'one')
  const reminder = page.locator('.backup-reminder')
  const reopen = async () => { await page.getByRole('button', { name: 'Lock vault' }).click(); await unlock(page); await expect(page.locator('.record').first()).toBeVisible() }
  await reopen()
  await expect(reminder).toHaveCount(0)

  await page.clock.setSystemTime(start + 15 * day)
  await reopen()
  await expect(reminder).toContainText('never been exported')
  await reminder.getByRole('button', { name: 'Later' }).click()
  await expect(reminder).toHaveCount(0)
  await reopen()
  const download = page.waitForEvent('download')
  await reminder.getByRole('button', { name: 'Export now' }).click()
  await download
  await expect(reminder).toHaveCount(0)

  await page.clock.setSystemTime(start + 30 * day)
  await reopen()
  await page.getByRole('button', { name: 'Settings' }).click()
  await expect(page.getByText('Last exported from this device on')).toBeVisible()
  await expect(reminder).toHaveCount(0)
  await page.getByRole('button', { name: 'Vault', exact: true }).click()
  await addLogin(page, 'Bank', 'two')
  await expect(reminder).toContainText('Your last backup was on')
})

test('finds reused and weak passwords and clears them once changed', async ({ browser }) => {
  const page = await device(browser)
  await createVault(page)
  for (const [title, password] of [['Mail', 'v8#Tq2!mZr6^Lw9@'], ['Shop', 'v8#Tq2!mZr6^Lw9@'], ['Forum', 'hunter2']]) await addLogin(page, title, password)
  await page.getByRole('button', { name: 'Health' }).click()
  const reused = page.getByRole('region', { name: 'Reused passwords' }); const weak = page.getByRole('region', { name: 'Weak passwords' })
  await expect(reused.getByRole('button')).toHaveText([/Mail/, /Shop/])
  await expect(weak.getByRole('button')).toHaveText([/Forum.*Only 7 characters long/])
  await expect(page.locator('.health')).not.toContainText('hunter2')
  for (const [button, password] of [[reused.getByRole('button').first(), 'Kp4&nX9!sQ2^bV7@'], [weak.getByRole('button').first(), 'Rz6%hJ3!wD8^cM5@']] as const) {
    await button.click()
    await page.locator('.editor').getByLabel('Password', { exact: true }).fill(password)
    await page.getByRole('button', { name: 'Save item' }).click()
  }
  await expect(page.getByText('Every login has its own password.')).toBeVisible()
  await expect(page.getByText('No obviously weak passwords found.')).toBeVisible()
})

test('shows item details without editing and only links real web addresses', async ({ browser }) => {
  const page = await device(browser)
  await createVault(page)
  await page.getByLabel('Choose provider export').setInputFiles({ name: 'export.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ items: [
    { type: 1, name: 'Good', login: { username: 'sam', password: 'pa55-word-here', uris: [{ uri: 'https://good.test' }] } },
    { type: 1, name: 'Odd', login: { username: 'sam', password: 'x', uris: [{ uri: 'javascript:alert(1)' }] } },
  ] })) })
  await page.getByRole('button', { name: 'Import 2 items' }).click()
  const detail = page.locator('.detail')
  await page.locator('.record', { hasText: 'Good' }).locator('.record-main').click()
  await expect(page.locator('.editor')).toHaveCount(0)
  await expect(detail).not.toContainText('pa55-word-here')
  await detail.getByRole('button', { name: 'Show' }).click()
  await expect(detail).toContainText('pa55-word-here')
  await expect(detail.getByRole('link')).toHaveAttribute('href', 'https://good.test/')
  await page.locator('.record', { hasText: 'Odd' }).locator('.record-main').click()
  await expect(detail).toContainText('javascript:alert(1)')
  await expect(detail.getByRole('link')).toHaveCount(0)
})

test('asks before Escape discards an edited item', async ({ browser }) => {
  const context = await browser.newContext()
  const page = await context.newPage()
  await page.goto('/')
  await createVault(page)
  await addLogin(page, 'Bank', 'first-password')
  await editItem(page, 'Bank')
  await page.getByLabel('Title').fill('Bank edited')
  let asked = 0
  page.once('dialog', (dialog) => { asked += 1; void dialog.dismiss() })
  await page.keyboard.press('Escape')
  await expect(page.getByLabel('Title')).toHaveValue('Bank edited')
  page.once('dialog', (dialog) => { asked += 1; void dialog.accept() })
  await page.keyboard.press('Escape')
  await expect(page.locator('.editor')).toHaveCount(0)
  expect(asked).toBe(2)
  await expect(page.locator('.record')).toHaveText([/^BBank/])
})
