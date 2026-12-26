import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react'
import { kindName, kindPlural, kinds, primary, webAddress } from './records'
import type { RecordKind, VaultRecord } from './types'
import { Characters, type Copy, CopyButton, Icon, Tag, TotpCode } from './ui'

function NewItem({ onCreate }: { onCreate: (kind: RecordKind) => void }) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const outside = (event: PointerEvent) => { if (!root.current?.contains(event.target as Node)) setOpen(false) }
    const escape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    window.addEventListener('pointerdown', outside); window.addEventListener('keydown', escape)
    return () => { window.removeEventListener('pointerdown', outside); window.removeEventListener('keydown', escape) }
  }, [open])
  return <div className="new-item" ref={root}>
    <button className="primary" aria-expanded={open} onClick={() => setOpen(!open)}>New item</button>
    {open && <div className="menu">{kinds.map((kind) => <button key={kind} onClick={() => { setOpen(false); onCreate(kind) }}><i className={`dot tag-${kind}`} />{kindName[kind]}</button>)}</div>}
  </div>
}

function Row({ label, value, secret, onCopy, children }: { label: string; value?: string; secret?: boolean; onCopy: Copy; children?: ReactNode }) {
  const [shown, setShown] = useState(false)
  if (!value) return null
  return <div className="row">
    <dt>{label}</dt>
    <dd className={secret ? 'mono' : undefined}>{children ?? (secret ? shown ? <Characters value={value} /> : <span className="masked" aria-label="Hidden">••••••••••</span> : value)}</dd>
    <div className="row-actions">
      {secret && <button className="small" aria-pressed={shown} onClick={() => setShown(!shown)}>{shown ? 'Hide' : 'Show'}</button>}
      <CopyButton value={value} what={label.toLowerCase()} onCopy={onCopy} />
    </div>
  </div>
}

function Detail({ record, onCopy, onEdit, onBack }: { record: VaultRecord; onCopy: Copy; onEdit: () => void; onBack: () => void }) {
  const link = record.url && webAddress(record.url)
  return <article className="detail" aria-label={record.title}>
    <button className="back" onClick={onBack}><Icon name="back" />All items</button>
    <header><Tag kind={record.kind} title={record.title} large /><div><h2>{record.title}</h2><p>{kindName[record.kind]}</p></div><button onClick={onEdit}>Edit</button></header>
    <dl>
      <Row label="Username" value={record.username} onCopy={onCopy} />
      <Row label="Password" value={record.password} secret onCopy={onCopy} />
      {record.totpSecret && <div className="row"><dt>One-time code</dt><dd><TotpCode secret={record.totpSecret} onCopy={onCopy} /></dd></div>}
      <Row label="Website" value={record.url} onCopy={onCopy}>{link && <a href={link} target="_blank" rel="noreferrer">{record.url}</a>}</Row>
      <Row label="Card number" value={record.number} secret onCopy={onCopy} />
      <Row label="Cardholder" value={record.holder} onCopy={onCopy} />
      <Row label="Expiry" value={record.expiry} onCopy={onCopy} />
      <Row label="CVC" value={record.cvc} secret onCopy={onCopy} />
      <Row label="PIN" value={record.pin} secret onCopy={onCopy} />
      <Row label="Secret" value={record.value} secret onCopy={onCopy} />
      {record.customFields.map((field, index) => <Row key={index} label={field.label || 'Custom field'} value={field.value} secret={!webAddress(field.value)} onCopy={onCopy} />)}
      <Row label="Notes" value={record.notes} onCopy={onCopy} />
      {record.tags.length > 0 && <div className="row"><dt>Tags</dt><dd>{record.tags.join(', ')}</dd></div>}
    </dl>
    <p className="muted">Last changed {new Date(record.updatedAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</p>
  </article>
}

export function VaultScreen({ records, selectedId, onSelect, onCopy, onCreate, onEdit, onImport }: {
  records: VaultRecord[]; selectedId?: string; onSelect: (id?: string) => void; onCopy: Copy
  onCreate: (kind: RecordKind) => void; onEdit: (record: VaultRecord) => void; onImport: () => void
}) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<RecordKind | 'all'>('all')
  const visible = useMemo(() => records.filter((record) => (filter === 'all' || record.kind === filter)
    && `${record.title} ${record.username ?? ''} ${record.url ?? ''} ${record.tags.join(' ')}`.toLowerCase().includes(query.trim().toLowerCase())), [records, filter, query])
  const selected = records.find((record) => record.id === selectedId)
  const present = kinds.filter((kind) => records.some((record) => record.kind === kind))

  return <div className={`cabinet${selected ? ' has-selection' : ''}`}>
    <section className="list" aria-label="Items">
      <header><h1>Your vault</h1><NewItem onCreate={onCreate} /></header>
      {records.length > 0 && <>
        <input type="search" aria-label="Search vault" placeholder="Search by name, username, site or tag" value={query} onChange={(event) => setQuery(event.target.value)} />
        {present.length > 1 && <div className="filters" role="group" aria-label="Filter by type">
          <button aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>All</button>
          {present.map((kind) => <button key={kind} aria-pressed={filter === kind} onClick={() => setFilter(kind)}><i className={`dot tag-${kind}`} />{kindPlural[kind]}</button>)}
        </div>}
      </>}
      <ul className="records">{visible.map((record) => {
        const main = primary(record)
        return <li className="record" key={record.id}>
          <button className="record-main" aria-current={record.id === selectedId || undefined} onClick={() => onSelect(record.id)}>
            <Tag kind={record.kind} title={record.title} />
            <span className="record-text"><strong>{record.title}</strong><span>{record.username || record.url || record.holder || record.tags.join(', ') || kindName[record.kind]}</span></span>
          </button>
          {main.value && <CopyButton value={main.value} what={main.label} onCopy={onCopy} />}
        </li>
      })}</ul>
      {records.length > 0 && !visible.length && <div className="empty"><h2>Nothing matches</h2><p>Try a different word or show all types.</p><button onClick={() => { setQuery(''); setFilter('all') }}>Show all items</button></div>}
      {!records.length && <div className="empty"><h2>Your vault is empty</h2><p>Add your first login, or bring your passwords over from Chrome or Bitwarden.</p><button className="primary" onClick={() => onCreate('login')}>Add a login</button><button onClick={onImport}>Import passwords</button></div>}
    </section>
    <section className="detail-pane" aria-label="Item details">
      {selected ? <Detail key={selected.id} record={selected} onCopy={onCopy} onEdit={() => onEdit(selected)} onBack={() => onSelect(undefined)} />
        : <p className="placeholder">{records.length ? 'Choose an item to see its details.' : 'Item details appear here.'}</p>}
    </section>
  </div>
}
