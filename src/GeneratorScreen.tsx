import { useEffect, useState } from 'react'
import { passphrase, password, type PasswordOptions } from './generator'
import { Characters, type Copy } from './ui'

const groups = { lower: { label: 'lowercase', size: 25 }, upper: { label: 'uppercase', size: 24 }, numbers: { label: 'numbers', size: 8 }, symbols: { label: 'symbols', size: 23 } }
const groupKeys = Object.keys(groups) as Array<keyof typeof groups>

export function GeneratorScreen({ onUse, onCopy }: { onUse: (value: string) => void; onCopy: Copy }) {
  const [mode, setMode] = useState<'password' | 'passphrase'>('password')
  const [options, setOptions] = useState<PasswordOptions>({ length: 20, lower: true, upper: true, numbers: true, symbols: true })
  const [count, setCount] = useState(5)
  const [separator, setSeparator] = useState('-')
  const [value, setValue] = useState('')
  const make = () => mode === 'password' ? password(options) : passphrase(count, separator, true, true)
  useEffect(() => { setValue(mode === 'password' ? password(options) : passphrase(count, separator, true, true)) }, [mode, options, count, separator])
  const selected = groupKeys.filter((key) => options[key])
  // Passphrases draw from 2,048 words (11 bits each) plus two digits from 2 to 9.
  const bits = Math.floor(mode === 'password' ? options.length * Math.log2(selected.reduce((total, key) => total + groups[key].size, 0)) : count * 11 + 6)
  return <div className="page generator">
    <h1>Password generator</h1>
    <output className="mono"><Characters value={value} /></output>
    <div className="actions"><button className="primary" onClick={() => onUse(value)}>Use in new login</button><button onClick={() => { void onCopy(value) }}>Copy</button><button onClick={() => setValue(make())}>Make another</button></div>
    <div className="segmented" role="group" aria-label="Kind of password"><button aria-pressed={mode === 'password'} onClick={() => setMode('password')}>Random characters</button><button aria-pressed={mode === 'passphrase'} onClick={() => setMode('passphrase')}>Memorable words</button></div>
    {mode === 'password' ? <>
      <label className="slider"><span>Length <b>{options.length}</b></span><input type="range" min="12" max="64" value={options.length} onChange={(event) => setOptions({ ...options, length: Number(event.target.value) })} /></label>
      <div className="checks">{groupKeys.map((key) => <label key={key}><input type="checkbox" checked={options[key]} disabled={options[key] && selected.length === 1} onChange={() => setOptions({ ...options, [key]: !options[key] })} />Include {groups[key].label}</label>)}</div>
    </> : <>
      <label className="slider"><span>Words <b>{count}</b></span><input type="range" min="4" max="8" value={count} onChange={(event) => setCount(Number(event.target.value))} /></label>
      <label className="separator">Between words<input value={separator} maxLength={2} onChange={(event) => setSeparator(event.target.value)} /></label>
    </>}
    <p className="muted">About {bits} bits of randomness. {bits >= 75 ? 'Strong enough for any account.' : 'Fine for most websites. Make it longer for email, banking or a master password.'}</p>
  </div>
}
