const lower = 'abcdefghijkmnopqrstuvwxyz'
const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ'
const digits = '23456789'
const symbols = '!@#$%^&*()-_=+[]{};:,.?'
import { wordlist } from '@scure/bip39/wordlists/english.js'

const words = wordlist

function sampleBelow(size: number) {
  const range = 0x1_0000_0000
  const limit = Math.floor(range / size) * size
  let sample: number
  do { sample = crypto.getRandomValues(new Uint32Array(1))[0] } while (sample >= limit)
  return sample % size
}
function choose(source: string) { return source[sampleBelow(source.length)] }
function shuffle(values: string[]) {
  for (let i = values.length - 1; i > 0; i -= 1) {
    const j = sampleBelow(i + 1)
    ;[values[i], values[j]] = [values[j], values[i]]
  }
  return values
}
export type PasswordOptions = { length: number; lower: boolean; upper: boolean; numbers: boolean; symbols: boolean }
export function password(options: PasswordOptions) {
  const groups = [options.lower && lower, options.upper && upper, options.numbers && digits, options.symbols && symbols].filter(Boolean) as string[]
  if (!groups.length) throw new Error('Choose at least one character group.')
  if (options.length < groups.length) throw new Error('Length is shorter than the selected character groups.')
  const all = groups.join('')
  const result = groups.map(choose)
  while (result.length < options.length) result.push(choose(all))
  return shuffle(result).join('')
}
export function passphrase(count = 5, separator = '-', capitalize = false, suffixNumber = false) {
  const selected = Array.from({ length: count }, () => {
    const word = words[sampleBelow(words.length)]
    return capitalize ? `${word[0].toUpperCase()}${word.slice(1)}` : word
  })
  const phrase = selected.join(separator)
  return suffixNumber ? `${phrase}${separator}${choose(digits)}${choose(digits)}` : phrase
}
export function estimateBits(length: number, alphabetSize: number) { return Math.floor(length * Math.log2(alphabetSize)) }
