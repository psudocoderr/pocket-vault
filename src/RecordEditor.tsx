import { type FormEvent, useId, useState } from 'react'
import { password } from './generator'
import { kindName } from './records'
import type { NewVaultRecord, VaultRecord } from './types'
import { Field, Icon, Modal, PasswordField, TotpCode } from './ui'

type TextKey = 'title' | 'username' | 'password' | 'totpSecret' | 'url' | 'holder' | 'number' | 'expiry' | 'cvc' | 'pin' | 'value' | 'notes'

export function RecordEditor({ record, onClose, onSave, onDelete }: { record: VaultRecord; onClose: () => void; onSave: (record: NewVaultRecord) => Promise<void>; onDelete?: () => Promise<void> }) {
  const [form, setForm] = useState(record)
  const [tags, setTags] = useState(record.tags.join(', '))
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const notesId = useId()
  const heading = record.id ? 'Edit item' : `New ${kindName[record.kind].toLowerCase()}`
  const run = async (action: () => Promise<void>) => {
    setError(''); setBusy(true)
    try { await action() } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not store this change.') } finally { setBusy(false) }
  }
  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (!form.title.trim()) { setError('Give this item a title.'); return }
    await run(() => onSave({ ...form, tags: tags.split(',').map((tag) => tag.trim()).filter(Boolean) }))
  }
  const close = () => {
    const changed = tags !== record.tags.join(', ') || JSON.stringify(form) !== JSON.stringify(record)
    if (!changed || window.confirm('Discard your changes to this item?')) onClose()
  }
  const text = (key: TextKey) => ({ value: form[key] ?? '', onChange: (event: { target: { value: string } }) => setForm({ ...form, [key]: event.target.value }) })
  const setCustom = (index: number, change: Partial<VaultRecord['customFields'][number]>) => setForm({ ...form, customFields: form.customFields.map((field, position) => position === index ? { ...field, ...change } : field) })

  return <Modal label={heading} className="editor" onClose={close}><form onSubmit={submit}>
    <header><h2>{heading}</h2><button type="button" className="quiet" aria-label="Close" onClick={close}><Icon name="close" /></button></header>
    <div className="fields">
      <Field label="Title" required {...text('title')} />
      {record.kind === 'login' && <>
        <Field label="Username or email" autoComplete="off" {...text('username')} />
        <PasswordField label="Password" autoComplete="new-password" {...text('password')}>
          <button type="button" onClick={() => setForm({ ...form, password: password({ length: 20, lower: true, upper: true, numbers: true, symbols: true }) })}>Generate</button>
        </PasswordField>
        <Field label="Website" type="url" placeholder="https://" {...text('url')} />
        <PasswordField label="Authenticator setup key" autoComplete="off" hint="Optional. Paste the setup key your account shows when you turn on two-step sign-in." {...text('totpSecret')} />
        {form.totpSecret && <TotpCode secret={form.totpSecret} />}
      </>}
      {record.kind === 'card' && <>
        <Field label="Cardholder" autoComplete="off" {...text('holder')} />
        <PasswordField label="Card number" autoComplete="off" inputMode="numeric" {...text('number')} />
        <Field label="Expiry" placeholder="MM/YY" autoComplete="off" {...text('expiry')} />
        <PasswordField label="CVC" autoComplete="off" inputMode="numeric" {...text('cvc')} />
        <PasswordField label="PIN" autoComplete="off" inputMode="numeric" {...text('pin')} />
      </>}
      {record.kind === 'secret' && <PasswordField label="Secret value" autoComplete="off" {...text('value')} />}
      <div className="field"><label htmlFor={notesId}>Notes</label><textarea id={notesId} rows={record.kind === 'note' ? 8 : 3} {...text('notes')} /></div>
      <Field label="Tags" placeholder="work, personal" value={tags} onChange={(event) => setTags(event.target.value)} />
      <fieldset><legend>Extra fields</legend>
        {form.customFields.map((field, index) => <div className="custom-row" key={index}>
          <input aria-label="Extra field label" placeholder="Label" value={field.label} onChange={(event) => setCustom(index, { label: event.target.value })} />
          <input aria-label="Extra field value" placeholder="Value" value={field.value} onChange={(event) => setCustom(index, { value: event.target.value })} />
          <button type="button" className="quiet" aria-label="Remove field" onClick={() => setForm({ ...form, customFields: form.customFields.filter((_, position) => position !== index) })}><Icon name="close" /></button>
        </div>)}
        <button type="button" onClick={() => setForm({ ...form, customFields: [...form.customFields, { label: '', value: '' }] })}>Add a field</button>
      </fieldset>
    </div>
    <footer>
      {error && <p className="error" role="alert">{error}</p>}
      {onDelete && <button type="button" className="danger" disabled={busy} onClick={() => { void run(onDelete) }}>Delete item</button>}
      <span className="spacer" /><button type="button" onClick={close}>Cancel</button><button className="primary" disabled={busy}>Save item</button>
    </footer>
  </form></Modal>
}
