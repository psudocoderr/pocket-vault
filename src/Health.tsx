import { useMemo } from 'react'
import { checkHealth } from './passwordHealth'
import type { VaultRecord } from './types'

export function Health({ records, onEdit }: { records: VaultRecord[]; onEdit: (record: VaultRecord) => void }) {
  const { checked, reused, weak } = useMemo(() => checkHealth(records), [records])
  const item = (record: VaultRecord, detail?: string) => <li key={record.id}><button onClick={() => onEdit(record)}><strong>{record.title}</strong><span>{detail ?? record.username}</span></button></li>
  if (!checked) return <div className="page"><h1>Password health</h1><div className="empty"><h2>No passwords to check</h2><p>Add or import logins to check them for reused and weak passwords.</p></div></div>
  return <div className="page health">
    <h1>Password health</h1>
    <p className="muted">Checked {checked} login{checked === 1 ? '' : 's'} on this device. Choose one to change its password.</p>
    <section aria-label="Reused passwords"><h2>Reused passwords</h2>
      {reused.length ? reused.map((group) => <div className="health-group" key={group[0].id}><p>{group.length} logins share one password</p><ul>{group.map((record) => item(record))}</ul></div>) : <p className="muted">Every login has its own password.</p>}
    </section>
    <section aria-label="Weak passwords"><h2>Weak passwords</h2>
      {weak.length ? <ul>{weak.map(({ record, reason }) => item(record, reason))}</ul> : <p className="muted">No obviously weak passwords found.</p>}
    </section>
  </div>
}
