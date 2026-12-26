import type { Change, Revision } from './types'

function list(names: string[]) {
  return names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ')
}
export function HistoryScreen({ revisions, onRestore }: { revisions: Revision[]; onRestore: (id: string) => void }) {
  // Deletions only store an id, so names come from the latest revision that still had the item.
  const titles = new Map<string, string>()
  for (const revision of [...revisions].reverse()) for (const change of revision.changes) if (change.type === 'upsert') titles.set(change.record.id, change.record.title)
  const saved = (changes: Change[]) => changes.flatMap((change) => change.type === 'upsert' ? [change.record.title] : [])
  const deleted = (changes: Change[]) => changes.flatMap((change) => change.type === 'delete' ? [titles.get(change.recordId) ?? 'an item'] : [])
  return <div className="page history">
    <h1>History</h1>
    <p className="muted">Every change is kept, encrypted. Restoring brings back the items as they were saved then and leaves the rest of the vault alone.</p>
    {revisions.length ? <ol>{revisions.map((revision) => {
      const kept = saved(revision.changes); const gone = deleted(revision.changes)
      return <li key={revision.id}>
        <div><strong>{[kept.length && `Saved ${list(kept)}`, gone.length && `Deleted ${list(gone)}`].filter(Boolean).join('. ')}</strong><time dateTime={revision.createdAt}>{new Date(revision.createdAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</time></div>
        {kept.length ? <button onClick={() => onRestore(revision.id)}>Restore this version</button> : <span className="hint">To bring it back, restore an earlier version.</span>}
      </li>
    })}</ol> : <div className="empty"><h2>No changes yet</h2><p>Once you save an item, each version appears here.</p></div>}
  </div>
}
