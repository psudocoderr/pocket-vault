import { conflictSuffix } from './vault'
import type { VaultRecord } from './types'

type Keep = 'copy' | 'original' | 'both'
type Field = { label: string; secret?: boolean; read: (record: VaultRecord) => string }

const fields: Field[] = [
  { label: 'Title', read: (record) => record.title.replace(conflictSuffix, '') },
  { label: 'Username', read: (record) => record.username ?? '' },
  { label: 'Password', secret: true, read: (record) => record.password ?? '' },
  { label: 'Website', read: (record) => record.url ?? '' },
  { label: 'Cardholder', read: (record) => record.holder ?? '' },
  { label: 'Card number', secret: true, read: (record) => record.number ?? '' },
  { label: 'Expiry', read: (record) => record.expiry ?? '' },
  { label: 'CVC', secret: true, read: (record) => record.cvc ?? '' },
  { label: 'PIN', secret: true, read: (record) => record.pin ?? '' },
  { label: 'Secret value', secret: true, read: (record) => record.value ?? '' },
  { label: 'Notes', read: (record) => record.notes ?? '' },
  { label: 'Tags', read: (record) => record.tags.join(', ') },
  { label: 'Custom fields', secret: true, read: (record) => record.customFields.map((field) => `${field.label}=${field.value}`).join('\n') },
]

function Version({ name, record, differing, action, onKeep }: { name: string; record: VaultRecord; differing: Field[]; action: string; onKeep: () => void }) {
  return <div className="conflict-version">
    <strong>{name}</strong>
    <span className="muted">Saved {new Date(record.updatedAt).toLocaleString()}</span>
    <dl>{differing.map((field) => <div key={field.label}><dt>{field.label}</dt><dd>{field.secret ? (field.read(record) ? '•••••• (differs)' : 'empty') : field.read(record) || 'empty'}</dd></div>)}</dl>
    <button onClick={onKeep}>{action}</button>
  </div>
}

export function Conflicts({ records, onResolve }: { records: VaultRecord[]; onResolve: (copyId: string, keep: Keep) => void }) {
  const copies = records.filter((record) => record.conflictOf)
  if (!copies.length) return null
  return <section className="conflicts" aria-label="Sync conflicts">
    <h2>{copies.length} sync conflict{copies.length === 1 ? '' : 's'} to resolve</h2>
    {copies.map((copy) => {
      const original = records.find((record) => record.id === copy.conflictOf)
      const title = (original ?? copy).title.replace(conflictSuffix, '')
      if (!original) return <article key={copy.id}>
        <p><b>{title}</b> was edited on one device and deleted on another.</p>
        <div className="conflict-actions"><button className="primary" onClick={() => onResolve(copy.id, 'copy')}>Keep the edited item</button><button onClick={() => onResolve(copy.id, 'original')}>Delete it</button></div>
      </article>
      const differing = fields.filter((field) => field.read(original) !== field.read(copy))
      return <article key={copy.id}>
        <p><b>{title}</b> was changed on two devices before they synced. Choose which version to keep.</p>
        <div className="conflict-versions">
          <Version name="Version A" record={original} differing={differing} action="Keep version A" onKeep={() => onResolve(copy.id, 'original')} />
          <Version name="Version B" record={copy} differing={differing} action="Keep version B" onKeep={() => onResolve(copy.id, 'copy')} />
        </div>
        <button className="link" onClick={() => onResolve(copy.id, 'both')}>Keep both as separate items</button>
      </article>
    })}
  </section>
}
