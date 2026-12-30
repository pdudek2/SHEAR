import { catalogueCandidates, GENERIC_NAMES, matchExerciseName, type ExerciseRef, type MatchCandidate, type NameMatch } from './exerciseMatch'
import { normalizeExerciseName } from '../../data/exercises'
import { kgToDisplayWeight, type WeightUnits } from './weightUnits'
import { MAX_SESSION_EXERCISES, MAX_SET_REPS, MAX_SET_WEIGHT_KG } from './workoutLimits'

// Text format of a plan (PRODUCT.md, „Specyfikacja punktu 4A”). Every line of the input ends up in exactly one place:
// a day, an exercise or `skipped` with a reason.
export const MAX_PLAN_DAYS = 14
export const MAX_PLAN_SETS = 20
const MAX_NAME_LENGTH = 80
const LB_KG = 0.45359237

export interface ParsedExercise {
  line: number
  source: string
  name: string
  // Words the line had besides the name and the sets: a variant, "na łydkę", text after the weight.
  note: string | null
  sets: number
  targetReps: number
  targetWeight: number
  // Several set groups with different reps or weights were folded into one prescription.
  simplified: boolean
  match: NameMatch
  // The same exercise already appears earlier in this day.
  duplicate: boolean
  // The written line whose numbers were left unexplained or read by a guess; the preview shows it next to the numbers.
  check: string | null
}

export interface ParsedDay { name: string; line: number | null; exercises: ParsedExercise[] }

export type SkipReason = 'comment' | 'warmUp' | 'emptyDay' | 'tooManyDays' | 'tooManyExercises' | 'outOfRange' | 'measured'
export interface ParsedPlan {
  name: string | null
  days: ParsedDay[]
  skipped: { line: number; source: string; reason: SkipReason }[]
}

export function measuredPlanHint(parsed: ParsedPlan) {
  return parsed.skipped.some(line => line.reason === 'measured')
    ? 'Time and distance sets are not supported. Add an exercise with reps, like “Squat 3×8”.'
    : null
}

interface SetGroup { sets: number; reps: number; weight: number | null; written: boolean }

const NUM = '\\d+(?:[.,]\\d+)?'
const LETTER = 'a-z\\u00c0-\\u024f'
const TIME = `(?:s|secs?|seconds?|sek|sekund[aęy]?|min[0-5]\\d(?:s|sek)?|mins?|minut[aęy]?|minutes?|minucie|hours?|godz(?:in[aęy]?)?)(?![${LETTER}])`
// ″ and ′ are written by unitMarks, so a closing quote is not read as a unit.
const LENGTH = `(?:m(?!\\.\\s*[${LETTER}])|metr(?:y|[óo]w)?|met(?:er|re)s?|km|cm|miles?|ft|feet|yds?|yards?|inch(?:es)?|[″′])(?![${LETTER}])`
const UNIT = `(?:${TIME}|${LENGTH})`
const CLOCK = '\\d{1,2}:[0-5]\\d(?![\\d:]|\\s*(?:kg|lbs?))'
const MEASURE = `(?:${CLOCK}|${NUM}(?:\\s*[-–]\\s*${NUM})?\\s*${UNIT})`
// The second number of "3x8-12" is not taken when a unit follows it: "3x5 - 100kg" is a weight after a dash, "3x5 - 90s" a rest.
// Effort, percent, 1RM, rest and tempo stay in the note; without this their number would be read as kilograms.
const GROUP = new RegExp(`(\\d{1,3})\\s*[x×*]\\s*(\\d{1,4}(?![\\d]|[.,]\\d)|(?:amrap|maks|max|failure)\\b)(?:\\s*[-–]\\s*(\\d{1,4})(?![\\d.,]*\\s*(?:kg|lbs?|${TIME})|\\d))?|([1-9]\\d?(?:\\s*\\/\\s*[1-9]\\d?)+)(?![\\d/])`, 'i')
const ASIDE = `@?\\s*(?:rpe|rir)\\s*:?\\s*${NUM}(?:\\s*[-–]\\s*${NUM})?|\\b(?:rest|przerw[aęy]|tempo)\\s*:?\\s*\\d[\\d.,:/–-]*(?:\\s*${TIME})?|@?\\s*${NUM}(?:\\s*[-–]\\s*${NUM})?\\s*%|(?<![\\d.,])@?\\s*(?:10|\\d)(?:[.,]5)?\\s*(?:rpe|rir)\\b|(?<!@\\s*)(?<![\\d.,])${MEASURE}|\\b\\d{1,2}\\s*rm\\b`
// Sets counted in time or distance: "3x45s", "3x30-45 sek", "3x1:30", "3x45 (sec)", "45s x 3". Not the hold in "3x10x5s".
const MEASURED = new RegExp(`(?=\\d)(?<![\\d.,]|[x×*]\\s*)\\d{1,3}\\s*[x×*]\\s*(?:${CLOCK}|(${NUM})(?:(\\s*[-–]\\s*)(${NUM}))?(\\s*\\(?)(${UNIT}))|(?<![\\d.,])${NUM}\\s*${UNIT}\\s*[x×*]\\s*\\d`, 'gi')
const MEASURED_NAME = new RegExp(`[([]\\s*(?!s\\b|m\\b)${UNIT}\\s*[)\\]]`, 'i')
const MEASURE_START = new RegExp(`^${MEASURE}`, 'i')
const MEASURE_CELL = new RegExp(`^${MEASURE}\\.?$`, 'i')
const UNIT_START = new RegExp(`^\\s*${UNIT}`, 'i')
const LINE_MEASURE = new RegExp(`(?<![\\d.,])${MEASURE}\\.?`, 'gi')
// "2/0/2 tempo" goes before the sets so its slashes are not read as reps per set.
const TEMPO_FIRST = '\\d+(?:[/:–-]\\d+){2,}\\s*tempo\\b'
const TOKEN = new RegExp(`${TEMPO_FIRST}|${GROUP.source}|${ASIDE}|@\\s*(${NUM})\\s*(kg|lbs?)?|(${NUM})\\s*(kg|lbs?)?(?![\\d.,]*\\s*[x×*/])`, 'gi')
const WARM_UP = '(?:warm[\\s-]?ups?|rozgrzewk[aioę]|rozgrzewkowe)'
const NOTE_LINE = new RegExp(`^(?:super\\s?set|superseri[ae]|giant set|rest|przerwa|notes?|uwag[ai]|${WARM_UP})(?![a-z\\u00c0-\\u024f])`, 'i')
// The plan holds working sets only: "Warm-up: Squat 2x10", "Squat warm-up 2x10", "Squat 2x10 40kg (warm-up sets)".
const WARM_UP_NAME = new RegExp(`(?:^|[^a-z])${WARM_UP}(?![a-z\\u00c0-\\u024f])`, 'i')
const WARM_UP_NOTE = new RegExp(`^\\(?${WARM_UP}(?:\\s+(?:sets?|seri[ae]))?\\)?$`, 'i')
// "Week 1/2", "Mon 10/11", "Trening 12/11": a slash pair after a calendar word, or alone, is a heading and not two sets.
// Share text of other apps (Strong, Hevy): the exercise on its own line, then lines like "Set 2: 225 lbs x 5".
// A "W" set (Strong) is a warm-up.
const SET_LINE = /^(?:set\s*\d{1,2}|(w))\s*[:.)-]?\s*(?:\+?(\d+(?:[.,]\d+)?)\s*(kg|lbs?)?\s*[x×]\s*)?(\d{1,3})\s*(?:reps?\b)?(.*)$/i
const SET_START = /^(?:set\s*\d{1,2}|w)\s*[:.)-]?\s*(?:\+?\d+(?:[.,]\d+)?\s*(?:kg|lbs?)?\s*[x×]\s*)?/i
const SHARE_NOTE = /^(?:(?:mon|tue|wed|thu|fri|sat|sun)[a-z]*,?\s+(?:\d{1,2}\s+)?(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\b|(?:volume|duration|total|czas|objęto[sś][cć])\s*:)/i
const CALENDAR = /^(?:week|wk|tydz(?:ie[nń])?|tyg(?:odni[ae])?|day|dzie[nń]|mon|tue|wed|thu|fri|sat|sun|pon|wt|[śs]r|czw|pt|sob|niedz?|nd|trening|training|workout|session|sesja)[a-z\u00c0-\u024f]*\.?$/i

// 45″ and 1′: a quote mark after a number is a unit only when the text does not use such marks as quotes.
function unitMarks(text: string): string {
  const seconds = /(?:^|[^\d])["„“]/m.test(text) ? text : text.replace(/(\d)["”]/g, '$1″')
  return /(?:^|[\s(,;])['‘]/m.test(seconds) ? seconds
    : seconds.replace(/(\d)(?:''|’’)(?!\w)/g, '$1″').replace(/(\d)['’](?!\w)/g, '$1′')
}

function measuredSets(text: string): boolean {
  return [...text.matchAll(MEASURED)].some(([, low, dash, high, gap, unit]) => {
    if (low === undefined) return true
    // "3x5 M" and "3x5 (M)" are a medium day.
    if (/^m$/i.test(unit!) && (gap!.includes('(') || (gap && unit === 'M'))) return false
    if (high === undefined) return true
    // "3x30 - 45 s" is a range, "3x5 - 90 s" and "3x5 - 2 min" are reps and a rest.
    const [from, to] = [number(low), number(high)]
    return to > from && (!/\s/.test(dash!) || to <= Math.max(from * 2, from + 4))
  })
}

const round2 = (value: number) => Math.round(value * 100) / 100
const number = (text: string) => Number.parseFloat(text.replace(',', '.'))

function stripComment(text: string): { text: string; comment: boolean } {
  const cut = text.replace(/\/\/.*$/, '').replace(/\s#.*$/, '')
  return { text: cut, comment: cut.trim() !== text.trim() }
}

function cleanLead(text: string): string {
  return text
    // A chat export line: "[11/9/26, 8:03 PM] Coach: …" or "11/9/26, 20:03 - Coach: …".
    .replace(/^\[\d{1,2}[./]\d{1,2}[./]\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?\s*(?:[AP]M)?\]\s*[^:]{1,40}:\s*/i, '')
    .replace(/^\d{1,2}[./]\d{1,2}[./]\d{2,4},\s+\d{1,2}:\d{2}\s*(?:[AP]M)?\s+-\s+[^:]{1,40}:\s*/i, '')
    .replace(/^\s*(?:[-•*–]\s+|\d{1,2}[.)]\s+)+/, '')
    // Superset and tier labels: "A1 Bench", "T1: Squat".
    .replace(/^(?:[a-e][1-9]|t[1-3])[.:)]?\s+/i, '').replace(/\*\*/g, '').trim()
}

function headerName(text: string): string {
  return text.replace(/^#+\s*/, '').replace(/[\s:–—-]+$/, '').trim().slice(0, MAX_NAME_LENGTH)
}

// "3 sets x 8-10 reps", "3 sets of 5", "4 sets, 10 reps", "8 reps x 3 sets", "3 serie po 8" → "3x8"; "3 sets: 10, 8, 6" → "10/8/6".
// Reps before sets do not swap when that "sets" starts its own group: "2 sets of 12 reps, 1 set of 8 reps".
function plainSets(text: string): { text: string; guessed: boolean; measured: boolean } {
  let guessed = false
  const annotated = text
    .replace(/([x×*]\s*)(?:ok\.?|oko[lł]o|ca\.?|approx\.?|about|~)\s*(?=\d)/gi, '$1')
    .replace(/(\d{1,3}\s*[x×*]\s*\d{1,4})\s+(\(?min\.?)\s+(\d+(?:[.,]\d+)?\s*(?:kg|lbs?)\b)\)?/gi,
      (all, scheme: string, marker: string, weight: string) => {
        if (marker.toLowerCase() === 'min') {
          if (/\b(?:plank|deska|walk|carry|spacer|hold)\b/i.test(text)) return all
          guessed = true
        }
        return scheme + ' ' + weight + ' minimum'
      })
    .replace(/(\d+\s*(?:sets?|seri[ie]|serii)),\s*([^,]*(?:rest|przerw[aęy])[^,]*),\s*(\d+(?:\s*[-–]\s*\d+)?\s*(?:reps?|powt[a-zÀ-ɏ]*))/gi, '$1 $3, $2')
  const out = annotated
    .replace(/(\d{1,3})\s*(?:sets?|seri[ei]|serii|series)\s*(?:to|do)\s*(?:failure|upadku)/gi, '$1xfailure')
    // "225x5x3" is weight × reps × sets when the first number is too big for sets; "3x5x140" stays sets × reps × weight.
    .replace(/(\d{2,4}(?:[.,]\d+)?)\s*[x×*]\s*(\d{1,2})\s*[x×*]\s*(\d{1,2})(?![\d.,x×*])/gi,
      (all, weight: string, reps: string, sets: string) => (Number.parseFloat(weight) > 20 ? (guessed = true, `${sets}x${reps} ${weight}`) : all))
    // One set written weight first: "405x3", "100kg x5", "65% x5+" (5/3/1), so it is not read as 405 sets.
    .replace(/(?<![\d.,x×*])(\d{2,4}(?:[.,]\d+)?)\s*[x×]\s*(\d{1,2})\+?(?!\d|[.,]\d|\s*[x×*])/gi,
      (all, weight: string, reps: string) => (Number.parseFloat(weight) > 20 ? (guessed = true, `1x${reps} ${weight}`) : all))
    .replace(/(\d+(?:[.,]\d+)?)\s*(kg|lbs?|%)\s*[x×]\s*(\d{1,2})\+?(?!\d|[.,]\d|\s*[x×*])/gi, (_all, weight: string, unit: string, reps: string) =>
      `1x${reps} ${unit === '%' ? '@' : ''}${weight}${unit}`)
    .replace(/(\d{1,2})\s*(?:sets?|seri[ei]|serii|series)\s*:?\s*(\d{1,3}(?:\s*,\s*\d{1,3})+)(?![\d.,]*\s*(?:kg|lbs?))/gi,
      (all, count: string, list: string) => {
        const reps = list.split(',').map((value) => value.trim())
        return reps.length === Number(count) && reps.every((value) => /^[1-9]\d?$/.test(value)) ? reps.join('/') : all
      })
    .replace(/(\d{1,4})\s*reps?\s*[x×*,]?\s*(\d{1,3})\s*sets?(?![a-z\u00c0-\u024f])(?!\s*(?:of|po|[x×*:])\s*\d)/gi, '$2x$1')
    .replace(/(\d{1,3})\s*(?:sets?|seri[ei]|serii|series)(?![a-z\u00c0-\u024f])\s*(?:of|po|[x×*,:–-])?\s*(?!1x)(?=\d|amrap|maks|max|failure)/gi, '$1x')
  // Before the word "reps" goes: "3x8 reps min" is a minimum, not minutes.
  const measured = measuredSets(annotated) || (annotated !== out && measuredSets(out))
  const plain = out.replace(/(\d)\s*(?:reps?|powt(?:[óo]rze(?:[nń]|nia)|\.)?)(?![a-z\u00c0-\u024f])/gi, '$1')
  return { text: plain, guessed, measured }
}

function parseSets(rest: string, fallback: 'kg' | 'lb'): { groups: SetGroup[]; leftover: string; check: boolean } | null {
  const groups: SetGroup[] = []
  let unit: 'kg' | 'lb' | null = null
  const bare: SetGroup[] = []
  let leftover = ''
  let check = false
  let cursor = 0
  for (const token of rest.matchAll(TOKEN)) {
    const gap = rest.slice(cursor, token.index)
    if (/\d/.test(gap)) check = true
    leftover += ` ${gap}`
    cursor = token.index! + token[0].length
    const [, sets, reps, top, perSet, atWeight, atUnit, weight, weightUnit] = token
    if (sets !== undefined) {
      const count = Number(reps)
      const group: SetGroup = { sets: Number(sets), reps: Number.isNaN(count) ? 0 : count, weight: null, written: false }
      groups.push(group)
      if (Number.isNaN(count)) leftover += ` ${reps}`
      else if (top !== undefined) {
        // "3x6-15" is a rep range. With spaces, "3x5 - 100" is a weight when the number is too far from the reps to be one.
        const spaced = /\s[-–]|[-–]\s/.test(token[0])
        const far = Number(top) > Math.max(count * 2, count + 4)
        if (spaced && far) { group.weight = Number(top); group.written = true; bare.push(group) }
        else group.reps = Math.max(count, Number(top))
        if (spaced || Number(top) > 30) check = true
      }
    } else if (perSet !== undefined) {
      const list = perSet.split('/').map((value) => Number(value.trim()))
      for (const reps of list) groups.push({ sets: 1, reps, weight: null, written: false })
      if (list.some((reps) => reps > 30)) check = true
    } else if (atWeight === undefined && weight === undefined) {
      leftover += ` ${token[0]}`
      // "DB curl 3x12 25s" is 25 lb dumbbells as often as 25 seconds.
      if (/^\s*\d+\s*s$/i.test(token[0]) && !/\b(?:rest|przerwa|odpoczynek|hold|plank|pause|pauza|pauzą)/i.test(rest)) check = true
    } else {
      const current = groups.at(-1)
      const explicit = (atUnit ?? weightUnit)?.toLowerCase().startsWith('l') ? 'lb' : (atUnit ?? weightUnit) ? 'kg' : null
      unit ??= explicit
      if (!current || current.weight !== null) {
        leftover += ` ${token[0]}`
        check = true
        continue
      }
      // "Squat 3x5 week 2", "3x8, 8": a bare number after a word or a comma may be no weight at all.
      if (!explicit && atWeight === undefined && /[a-wyz\u00c0-\u024f,]/i.test(gap)) check = true
      // "Leg press 4x12 3 plates": a bare number followed by a word may count something else.
      const after = rest.slice(cursor).match(/^\s*([a-z\u00c0-\u024f]+)/i)?.[1]
      if (!explicit && after && !/^(?:rpe|rir|tempo|rest|przerwa|x)$/i.test(after)) check = true
      const kg = number(atWeight ?? weight!)
      current.weight = explicit === 'lb' ? -kg : kg
      current.written = true
      if (!explicit) bare.push(current)
    }
  }
  const tail = rest.slice(cursor)
  if (/\d/.test(tail)) check = true
  leftover += ` ${tail}`
  if (!groups.length) return null
  // A weight without a unit takes the line's unit; pounds are marked negative until then.
  for (const group of groups) {
    if (group.weight === null) continue
    const pounds = group.weight < 0 || (bare.includes(group) && (unit ?? fallback) === 'lb')
    group.weight = round2(Math.abs(group.weight) * (pounds ? LB_KG : 1))
  }
  // "1x10, 1x8, 2x9 57,5kg": a group without a weight takes the next one written, else the previous.
  groups.forEach((group, index) => {
    if (group.weight !== null) return
    group.weight = groups.slice(index + 1).find((next) => next.weight !== null)?.weight
      ?? groups.slice(0, index).reverse().find((previous) => previous.weight !== null)?.weight
      ?? 0
  })
  const words = leftover.trim().replace(/^\(([^()]*)\)$/, '$1').split(/[\s,;]+/).filter((word) => !/^(?:[^a-z\d\u00c0-\u024f]*|x)$/i.test(word))
  // "Curl 3x12 2x10kg": a unit left without its number means the weight was read as something else.
  if (words.some((word) => /^(?:kg|lbs?)$/i.test(word))) check = true
  return { groups, leftover: words.join(' '), check }
}

// A pasted table: spreadsheet cells come with tabs, a markdown table with pipes. A row is rewritten into an ordinary
// plan line ("Bench press 5x5 90 kg RPE 8") so one reader handles every notation. A number the columns do not explain
// marks the row to check, and a row that fits no reading is listed as unread instead of becoming a day.
type Column = 'day' | 'name' | 'sets' | 'set' | 'reps' | 'scheme' | 'weight' | 'rpe' | 'rir' | 'rest' | 'measure' | 'skip' | 'unknown'
interface TableState { columns: Column[] | null; unit: 'kg' | 'lbs' | null; tabs: boolean }
type TableRow = { skip: true } | { skip?: false; unread: 'outOfRange' | 'measured' } | { skip?: false; unread?: false; day: string | null; text: string; check: boolean }

// Tried in order: "Last week (kg)" is not the weight, a "Superset" column is not "Sets", "Sets x Reps" is one column.
const COLUMN_WORDS: [RegExp, Column][] = [
  [/^(?:(?:week\s?)?day|dzie[nń]|dni|workout|trening|session|sesja)(?![a-z])/, 'day'],
  [/previous|\bprev\b|\blast\b|\bthis\b|current|poprzedni|ostatni|obecn|aktualn|1\s?rm|\bmax\b|\bpr\b/, 'unknown'],
  [/super\s?set|superseri|^#$|^(?:no|nr|lp)\.?$|notes?|uwagi|komentarz|tempo|week|tydzie|body\s?weight|(?:masa|waga) cia|warm[\s-]?up|rozgrzewk/, 'skip'],
  [/sets?\s*(?:[x×/&]|and|i)\s*reps?|seri[ei]\s*[x×/]\s*powt/, 'scheme'],
  [/exercise|[cć]wiczeni|\bname\b|nazwa|movement|\blift\b/, 'name'],
  [/^(?:set|seria)(?:\s*(?:no|nr)\.?)?$/, 'set'],
  [/\bsets\b|seri[ei]\b|serii/, 'sets'],
  [/\breps?\b|repetitions|powt/, 'reps'],
  [/\bweight\b|\bload\b|\bkgs?\b|\blbs?\b|pounds|waga|masa|ci[eę][zż]ar|obci[aą][zż]eni/, 'weight'],
  [/\brpe\b/, 'rpe'], [/\brir\b/, 'rir'],
  [/\brest\b|przerw|odpoczyn/, 'rest'],
  [/\btime\b|\bczas\b|duration|distance|dystans|\bsec(?:ond)?s\b|\bsekundy\b/, 'measure'],
]
const TEXT_CELL = /[a-zÀ-ɏ]{2}/i
const unitOf = (text: string): 'kg' | 'lbs' | null => {
  const unit = text.match(/(kg|lb|pound|funt)/i)?.[1]?.toLowerCase()
  return unit ? (unit === 'kg' ? 'kg' : 'lbs') : null
}

function tableCells(raw: string): string[] | null {
  const clean = (cell: string) => cell.replace(/\*\*/g, '').trim()
  if (raw.split('\t').length >= 3) return raw.split('\t').map(clean)
  if (raw.split('|').length < 3) return null
  return raw.trim().replace(/^\||\|$/g, '').split('|').map(clean)
}

// "8", "8-10", "8/8/6", "max", "to failure", and "45s" for the line reader to leave out; from "10/side" or "5+" the leading number.
function repsCell(cell: string): { text: string; check: boolean } | null {
  const clean = cell.replace(/\s*(?:reps?|powt[a-zÀ-ɏ]*\.?)$/i, '').trim()
  if (/^(?:(?:to\s+)?failure|do upadku|amrap|max|maks)$/i.test(clean)) return { text: 'failure', check: false }
  if (/^(?:\d{1,3}(?:\s*[-–]\s*\d{1,3})?|[1-9]\d?(?:\s*\/\s*[1-9]\d?)+)$/.test(clean)) return { text: clean, check: false }
  if (MEASURE_CELL.test(clean)) return { text: clean, check: false }
  const lead = clean.match(/^\d{1,3}(?:\s*[-–]\s*\d{1,3})?/)
  return lead ? { text: lead[0], check: /\d/.test(clean.slice(lead[0].length)) } : null
}

// The row through its columns, or null when a cell does not fit its column.
function columnsRow(cells: string[], columns: Column[], unit: 'kg' | 'lbs'): { day: string | null; text: string; check: boolean } | 'measured' | null {
  const at = (column: Column) => cells[columns.indexOf(column)] ?? ''
  const name = at('name')
  if (!TEXT_CELL.test(name) || /^\d/.test(name)) return null
  let check = columns.some((column, index) => (column === 'unknown' || column === 'measure') && /^\d/.test(cells[index] ?? ''))

  if (columns.some((column, index) => column === 'measure' && /\d/.test(cells[index] ?? '')) && ![name, at('reps'), at('scheme')].some((cell) => /\d|amrap|max|maks|failure|upadku/i.test(cell))) return 'measured'

  let scheme = at('scheme').replace(/^(\d{1,2})\s*\/\s*(\d{1,3})$/, '$1x$2')
  if (!scheme) {
    // In a table that numbers its sets, "W" in that column is a warm-up set.
    if (columns.includes('set') && /^w/i.test(at('set'))) return { day: at('day') || null, text: `${name} 1x1 (warm-up)`, check: false }
    const count = (columns.includes('set') ? '1' : at('sets').replace(/\s*(?:sets?|seri[ei])$/i, '')).match(/^(\d{1,2})(?:\s*[-–]\s*(\d{1,2}))?$/)
    const reps = repsCell(at('reps'))
    if (!count || !reps) return null
    if (count[2] || reps.check) check = true
    const sets = count[2] ?? count[1]!
    const list = reps.text.split('/').map((value) => value.trim())
    // "8/8/6" names each set. "10/10" for 3 sets is ten a side, and any other mismatch is a guess.
    if (list.length === 1 || list.length === Number(sets)) scheme = list.length === 1 ? `${sets}x${reps.text}` : reps.text
    else { check = true; scheme = list.every((value) => value === list[0]) ? `${sets}x${list[0]}` : reps.text }
  } else if (!GROUP.test(plainSets(scheme).text)) return null

  const aside: string[] = []
  let weight = ''
  const cell = at('weight').replace(/^@\s*/, '')
  if (/%|rpe|rir/i.test(cell)) aside.push(cell)
  else if (MEASURE_CELL.test(cell) && !/^\d+\s*s$/i.test(cell)) {
    aside.push(cell)
    check = true
  } else if (/\d/.test(cell)) {
    // Anything but a plain number ("2x20", "BW+10", "20/25/30") is a guess at its largest number.
    const plain = cell.match(/^(\d+(?:[.,]\d+)?)\s*(?:kgs?|lbs?)?$/i)
    if (!plain) check = true
    const amount = plain ? plain[1]! : String(Math.max(...cell.match(/\d+(?:[.,]\d+)?/g)!.map(number)))
    weight = `${amount} ${unitOf(cell) ?? unit}`
  }
  if (/^\d/.test(at('rpe'))) aside.push(`RPE ${at('rpe')}`)
  if (/^\d/.test(at('rir'))) aside.push(`RIR ${at('rir')}`)
  if (at('rest')) aside.push(`rest ${at('rest')}`)
  return { day: at('day') || null, text: [name, scheme, weight, ...aside].filter(Boolean).join(' '), check }
}

// Without a header the usual order is assumed: the name, then sets, reps and weight. The text cell next to the numbers
// is the name, and a text cell right before it is the day.
function guessColumns(cells: string[]): { columns: Column[]; check: boolean } | null {
  const isText = (cell: string | undefined) => Boolean(cell) && TEXT_CELL.test(cell!) && !/^\d/.test(cell!)
  const firstNumber = cells.findIndex((cell, index) => /^\d/.test(cell) && cells.slice(0, index).some(isText))
  if (firstNumber < 0) return null
  const name = cells.map((cell, index) => (index < firstNumber && isText(cell) ? index : -1)).reduce((last, index) => Math.max(last, index), -1)
  const before = cells[name - 1]
  const day = isText(before) || /^[a-z]$/i.test(before ?? '') ? name - 1 : -1
  const numbers: Column[] = ['sets', 'reps', 'weight']
  const columns = cells.map((_, index): Column => (index === name ? 'name' : index === day ? 'day' : index >= firstNumber ? numbers.shift() ?? 'skip' : 'skip'))
  const [first, second] = [cells[firstNumber]!, cells[firstNumber + 1] ?? '']
  return { columns, check: cells.slice(firstNumber + 3).some(Boolean) || !second || Number.parseFloat(first) > Number.parseFloat(second) }
}

function tableRow(raw: string, state: TableState, units: WeightUnits, following: (offset: number) => string | undefined): TableRow | null {
  const cells = tableCells(raw)
  // Titles, notes and empty lines sit inside a sheet, so its header stays until another header replaces it.
  if (!cells) return null
  // A header read from a sheet does not describe a markdown table, nor the other way round.
  if (state.columns && state.tabs !== raw.includes('\t')) { state.columns = null; state.unit = null }
  const filled = cells.filter(Boolean)
  // A lone cell is a title or a day name in the sheet; it is read as an ordinary line.
  if (filled.length < 2) return filled.length ? { day: null, text: filled[0]!, check: false } : { skip: true }
  if (filled.every((cell) => /^:?-{2,}:?$/.test(cell))) return { skip: true }

  const header = cells.map((cell): Column | undefined => {
    const word = cell.toLowerCase().replace(/[[(][^\])]*[\])]|[:*]/g, '').trim()
    return COLUMN_WORDS.find(([pattern]) => pattern.test(word))?.[1]
  })
  if (!cells.some((cell) => /\d/.test(cell)) && header.filter((column) => column && column !== 'skip' && column !== 'unknown').length >= 2) {
    // "Exercise name" is recognised. A header that names only the numbers leaves its first unnamed column as the name,
    // or the column it calls "Workout".
    if (!header.includes('name')) header[header.includes(undefined) ? header.indexOf(undefined) : header.lastIndexOf('day')] = 'name'
    // Two columns of one kind ("Reps min", "Reps max"): the second is a number the row does not explain.
    for (const [index, column] of header.entries()) if (column && column !== 'skip' && column !== 'measure' && header.indexOf(column) < index) header[index] = 'unknown'
    // "Set" counts the sets unless the rows number them: somewhere the same exercise has n and then n + 1.
    const set = header.indexOf('set')
    if (set >= 0) {
      const nameAt = header.indexOf('name')
      const rows = Array.from({ length: 60 }, (_, offset) => tableCells(following(offset + 1) ?? '')).filter((row): row is string[] => Boolean(row?.[nameAt]))
      const numbered = rows.some((row, index) => index > 0 && row[nameAt] === rows[index - 1]![nameAt] && Number(row[set]) === Number(rows[index - 1]![set]) + 1)
      if (!numbered) header[set] = 'sets'
    }
    state.columns = header.includes('name') ? header.map((column) => column ?? 'unknown') : null
    state.unit = unitOf(cells[header.indexOf('weight')] ?? '')
    state.tabs = raw.includes('\t')
    return { skip: true }
  }

  const mapped = state.columns && columnsRow(cells, state.columns, state.unit ?? units)
  if (mapped === 'measured') return { unread: 'measured' }
  if (mapped) return mapped
  const guess = guessColumns(cells)
  const guessed = guess && columnsRow(cells, guess.columns, units)
  // A row that did not fit its own header was read by the usual order instead: that is a guess.
  if (guessed && guessed !== 'measured') return { ...guessed, check: guessed.check || guess.check || state.columns !== null }
  // Cells that hold their own notation ("3x8", "3 sets of 8") are read as an ordinary line, and so is a row without
  // numbers outside a headed table (a title). Under a header such a row is an exercise the columns could not read.
  const text = filled.join(' ')
  return GROUP.test(plainSets(text).text) || (!state.columns && !/\d/.test(text)) ? { day: null, text, check: false } : { unread: 'outOfRange' }
}

// The plan model has one rep target and one weight per exercise: sets add up, and the group with the most sets
// (then the heavier, then more reps) gives the reps and the weight.
function fold(all: SetGroup[]): { sets: number; reps: number; weight: number; simplified: boolean } {
  // "4x8 2x8 82 kg 2x8 91 kg": a first group that sums the rest is a summary, not more sets.
  const [head, ...tail] = all
  const summary = tail.length >= 2 && !head!.written && tail.every((group) => group.reps === head!.reps)
    && head!.sets === tail.reduce((sum, group) => sum + group.sets, 0)
  const groups = summary ? tail : all
  const main = [...groups].sort((a, b) => b.sets - a.sets || b.weight! - a.weight! || b.reps - a.reps)[0]!
  return {
    sets: groups.reduce((sum, group) => sum + group.sets, 0),
    reps: main.reps,
    weight: main.weight!,
    simplified: groups.some((group) => group.reps !== main.reps || group.weight !== main.weight),
  }
}

// A line can hold a whole day: "Mon – squat 3x8 60 kg, bench 3x8, plank 2x40 s". Each name with its own numbers becomes a
// line of its own. Text between two set groups that names no exercise ("back-off", "week 2") stays with its exercise.
const WEEKDAY = '(?:(?:mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?|sun)(?:day)?|poniedzia[lł]ek|pon|pn|wtorek|wt|[sś]roda|[sś]r|czwartek|czw|pi[aą]tek|pt|sobota|sob|niedziela|niedz|nd)'
const DAY_START = new RegExp(`^(?:${WEEKDAY}\\.?(?:\\s*[/+&,]\\s*${WEEKDAY}\\.?)*|(?:day|dzie[nń]|workout|trening|training|session|sesja)\\s*(?:\\d{1,2}|[a-e]))(?![${LETTER}\\d])`, 'i')
const LABEL_END = /\s*(?::|[–—]|\s-\s)\s*/g
const SEPARATOR = /[,;](?!\d)|\.(?=\s)|\s[-–—+|]\s(?!\s*\d)|\+(?=\s*[a-z\u00c0-\u024f])|(?<!\bw)\/(?=\s*[a-z\u00c0-\u024f])|\s\/\s|[•·→]/gi
const NUMBERED = /\s\d{1,2}[.)]\s+(?=[a-z\u00c0-\u024f])/gi
// Words written around sets that never name an exercise.
const SET_WORDS = new Set(`x xmax xmaks xamrap xfailure kg kgs lb lbs s sec sek min m reps rep powt powtorzen powtorzenia sets set seria serie serii series amrap max maks failure upadku do to of po
  and i oraz then next potem nastepnie plus or lub a the z ze na w with at up last first top ostatnia ostatnie ostatni pierwsza back off offs backoff backoffs drop dropset dropsets
  working work robocze robocza warm ups warmup rozgrzewka heavy light ciezko lekko pause paused pauza pauzy hold tempo rest przerwa przerwy odpoczynek rpe rir rm
  each side per hand arm leg reke strone noge kazda kazdej week wk tydzien tydz ok okolo about approx tylko only finisher burnout cluster myo single singles double doubles triple triples`.split(/\s+/))
const wordsOf = (text: string) => normalizeExerciseName(text).split(' ').filter((word) => word && !/^\d+[a-z]?$/.test(word))
const namesSomething = (text: string) => wordsOf(text).some((word) => !SET_WORDS.has(word))
const beforeNumber = (text: string) => text.replace(/^[^a-z\d\u00c0-\u024f]+|\d.*$/gis, '')

const LEAD_WEIGHT = new RegExp(`^(.*[${LETTER})])[\\s:–—,@-]+(${NUM}(?:\\s*(?:kg|lbs?))?)(?:\\s*((?:na (?:r[eę]k[eę]|stron[eę]|nog[eę])|per (?:hand|arm|side|leg)|each|/\\s*(?:hand|side|arm))))?$`, 'i')
const WRITTEN_WEIGHT = /^\s*[-–]?\s*\d|\d\s*(?:kg|lbs?)(?![a-z])|@\s*\d+(?:[.,]\d+)?(?!\s*(?:%|rpe|rir)|[\d.,])/i
const NOT_WEIGHT = new RegExp(`(?:^|[^${LETTER}])(?:maszyn\\w*|machine|nr|no|numer|level|poziom|phase|faza|block|blok|week|wk|tydz\\w*|day|dzie[nń]|set|seria|wersja|version|v)\\.?$`, 'i')
// "Warm-up: bike 5 min, push-ups 2x10" is all warm-up; "Warm-up 5 min, squat 3x5" is not.
const WHOLE_LINE = new RegExp(`^(?:(?:notes?|uwag[ai])(?![${LETTER}])|${WARM_UP}(?:\\s+(?:sets?|seri[ae]))?\\s*(?::|[–—]|\\s-\\s))`, 'i')
const ASIDE_LINE = new RegExp(`^(?:rest|przerwa|${WARM_UP})(?![${LETTER}])`, 'i')
const GROUP_LABEL = /^(?:super\s?set|superseri[ae]|giant set)\s*[a-e\d]?\s*[:–—-]\s*/i

interface LinePart { day: string | null; text: string; check: boolean }

const wordsIn = (candidates: MatchCandidate[]) => candidates.flatMap((candidate) => [candidate.name, ...(candidate.aliases ?? [])])
  .flatMap((name) => normalizeExerciseName(name).split(' '))
const CATALOGUE_WORDS = new Set(wordsIn(catalogueCandidates))

type KnownName = (name: string) => 'name' | 'variant' | null
// How the library knows a name, typos aside. A name opens with a word of the exercise, which spares most of the matching.
function knownNames(userExercises: MatchCandidate[]): KnownName {
  const own = new Set(wordsIn(userExercises))
  return (written) => {
    const name = written.replace(/[\s:–—,.-]+$/, '')
    const [first] = normalizeExerciseName(name).split(' ')
    if (!CATALOGUE_WORDS.has(first!) && !own.has(first!)) return null
    const match = matchExerciseName(name, userExercises)
    return match.status === 'matched' && match.via !== 'typo' ? match.via : null
  }
}

function lineParts(written: string, userExercises: MatchCandidate[], known: KnownName): LinePart[] {
  const text = written.replace(GROUP_LABEL, '')
  if (WHOLE_LINE.test(cleanLead(text))) return [{ day: null, text, check: false }]
  const counted = (part: string) => {
    const plain = plainSets(part)
    return GROUP.test(plain.text) || plain.measured
  }
  // The part before a cut is complete: it has its sets, or it is a warm-up, a rest or cardio.
  const settled = (part: string) => {
    const bare = cleanLead(part).replace(DAY_START, '').replace(/^[\s:.–—-]+/, '')
    return counted(part) || ASIDE_LINE.test(bare) || measuredExercise(bare, userExercises)
  }
  const masked = text.replace(/\([^()]*\)/g, (inner) => ' '.repeat(inner.length))
  const numbersFirst = /^\s*\d/.test(cleanLead(text))
  const cuts = new Map<number, { end: number; slash: boolean }>()
  for (const found of [...masked.matchAll(SEPARATOR), ...(/^\s*1[.)]\s/.test(text) ? masked.matchAll(NUMBERED) : [])]) {
    cuts.set(found.index!, { end: found.index! + found[0].length, slash: found[0].includes('/') })
  }
  // "Squat 3x5 100kg Bench press 3x5": without a separator only a name the library knows starts a new exercise.
  const unread: number[] = []
  let seen = { to: 0, sets: false }
  for (const run of masked.matchAll(/(?<=\d)[^\d]*[a-z\u00c0-\u024f][^\d]*(?=\d)/gi)) {
    const start = run.index!
    if ([...cuts.keys()].some((cut) => cut >= start && cut < start + run[0].length)) continue
    const words = [...run[0].matchAll(/[a-z\u00c0-\u024f][^\s,]*/gi)]
    const last = words.findIndex((word) => namesSomething(word[0]))
    if (last < 0) continue
    // "Leg press" opens with a word that is also written after sets.
    const name = words.slice(0, last + 1).find((word) => known(run[0].slice(word.index!)))
    // "3x10 squat 3x8 bench press": the next exercise opens with its sets.
    if (numbersFirst) {
      if (name) cuts.set(start + run[0].length, { end: start + run[0].length, slash: false })
      continue
    }
    const from = start + (name ?? words[last]!).index!
    const at = from - (masked.slice(0, from).match(/\b(?:[a-e][1-9]|t[1-3])[.:)]?\s+$/i)?.[0].length ?? 0)
    const opened = Math.max(0, ...[...cuts.values()].map(({ end }) => end).filter((end) => end <= at))
    // Only the new stretch is read, and the sets of a name stand near it: a long line stays quick.
    seen = { to: at, sets: seen.sets || counted(masked.slice(seen.to, at)) }
    if (!masked.slice(opened, at).trim() || !seen.sets || !counted(masked.slice(at, at + 160))) continue
    if (name) cuts.set(at, { end: at, slash: false })
    else unread.push(at)
  }

  const pieces: { start: number; from: number; slash: boolean }[] = [{ start: 0, from: 0, slash: false }]
  for (const [start, { end, slash }] of [...cuts].sort(([a], [b]) => a - b)) {
    if (start >= pieces.at(-1)!.from) pieces.push({ start, from: end, slash })
  }
  const starts: { start: number; from: number }[] = [pieces[0]!]
  pieces.slice(1).forEach((piece, index) => {
    if (!settled(text.slice(starts.at(-1)!.from, piece.start))) return
    const part = text.slice(piece.from, pieces[index + 2]?.start ?? text.length)
    const name = beforeNumber(cleanLead(part))
    const opens = DAY_START.test(part.trim()) ? counted(text.slice(piece.from)) : namesSomething(name)
      ? counted(part) || (/\d/.test(part) ? Boolean(known(name)) || measuredExercise(cleanLead(part), userExercises) : !piece.slash && known(part) === 'name')
      : counted(part) && (numbersFirst ? namesSomething(part) : false)
    if (opens) starts.push(piece)
  })
  const parts = starts.map((part, index): LinePart => {
    const end = starts[index + 1]?.start ?? text.length
    return { day: null, text: text.slice(part.from, end).trim(), check: unread.some((at) => at >= part.from && at < end) }
  })
  for (const part of parts) {
    const day = part.text.match(DAY_START)?.[0] ?? null
    const label = [...part.text.matchAll(LABEL_END)].reverse().find((end) => {
      const title = part.text.slice(0, end.index).replace(/\([^)]*\)/g, ' ').trim()
      const extra = day ? title.slice(day.length).replace(/^[\s:–—-]+/, '') : title
      const rest = part.text.slice(end.index + end[0].length)
      return (day ? !extra || splitDay(extra) : parts.length > 1 && splitDay(title)) && !/^\W*\d/.test(rest) && settled(rest)
    })
    if (label) Object.assign(part, { day: part.text.slice(0, label.index).trim(), text: part.text.slice(label.index + label[0].length) })
    else if (day) {
      const after = part.text.slice(day.length).replace(/^[\s:.–—-]+/, '')
      if (known(beforeNumber(after)) && settled(after)) Object.assign(part, { day, text: after })
    }
  }
  return parts
}

type Block = { header: { name: string; line: number } | null; exercises: ParsedExercise[]; overflow: number[] }

// Words that name a training day in a split; they are days when an exercise follows them.
const SPLIT_WORDS = new Set(['push', 'pull', 'legs', 'leg', 'upper', 'lower', 'upper body', 'lower body', 'full body', 'fbw', 'arms', 'arm',
  'shoulder', 'glute', 'cardio', 'gora', 'dol', 'gora ciala', 'dol ciala', 'cale cialo', 'pchanie', 'ciagniecie', 'ramiona', 'rece',
  ...Object.keys(GENERIC_NAMES)])
// "Upper A", "Push 1", "Leg day", "Chest & Triceps", "Klatka i triceps", "Push (chest, shoulders)": every part a split word.
const splitDay = (name: string) => {
  const parts = name.replace(/\([^)]*\)/g, ' ').split(/\s*[&+/]\s*|\s+(?:and|i|oraz)\s+/i).map((part) => normalizeExerciseName(part)
    .replace(/\b(?:day|dzien|trening|training|workout)\b/g, ' ').replace(/\s+/g, ' ').trim().replace(/\s+(?:[a-e]|\d+)$/, ''))
  return parts.length === 1 && /^[a-e]$/.test(parts[0]!) || parts.every((part) => SPLIT_WORDS.has(part))
}
const isExercise = (match: NameMatch) => match.status === 'matched' && match.via !== 'typo'

// The user may name their own exercise "Plank (sec)" or "Plank 60s"; its numbers are then theirs.
const isOwnName = (text: string, userExercises: MatchCandidate[]) => {
  const name = normalizeExerciseName(text)
  return userExercises.some((exercise) => normalizeExerciseName(exercise.name) === name)
}
// "Treadmill 20 min", "Plank 45s, 3 sets": an exercise done for a time, not the title of a day ("Squat day 60 min").
function measuredExercise(text: string, userExercises: MatchCandidate[]): boolean {
  const bare = text.replace(LINE_MEASURE, ' ')
  if (bare === text || /\b(?:rest|przerw[aęy]|odpoczynek)\b/i.test(text) || /^#|:\s*$/.test(text) || isOwnName(text, userExercises)) return false
  const name = bare.replace(/\b\d{1,2}\s*(?:sets?|seri[aei]|serii)(?![a-z\u00c0-\u024f])/i, ' ').replace(/[\s:–—,-]+$/, '').trim()
  if (/\d/.test(name) || name.split(/\s+/).some((word) => CALENDAR.test(word))) return false
  return /^(?:bieg|run|side plank)$/.test(normalizeExerciseName(name)) || isExercise(matchExerciseName(name, userExercises))
}

// Exact names, a simple plural read as its singular ("Leg curls", "Leg presses"); a typo is only a suggestion here, since
// nothing else on the line says this is an exercise ("Lower" is not Stationary Bike).
function nameOnlyMatch(name: string, userExercises: MatchCandidate[]): { match: NameMatch; typo: boolean } {
  let match = matchExerciseName(name, userExercises)
  for (const cut of [2, 1]) {
    if (isExercise(match) || !new RegExp(`[a-z]${cut === 2 ? 'es' : 's'}$`, 'i').test(name.trim())) continue
    const singular = matchExerciseName(name.trim().slice(0, -cut), userExercises)
    if (isExercise(singular)) match = singular
  }
  return match.status === 'matched' && match.via === 'typo'
    ? { match: { status: 'unknown', suggestions: [match.exercise] }, typo: true }
    : { match, typo: false }
}

// A list of names without sets (a trainer's note, a beginner's plan): every line was read as a day. When some of them
// are exercises, they get the editor's starting 4×8 to check. A heading ("Upper:", "## Push"), a calendar word, a split
// word before an exercise, or an unknown name that opens a paragraph stays a day; a misspelt exercise stays a row.
function namesOnly(headers: { name: string; line: number }[], lines: string[], userExercises: MatchCandidate[], skipped: ParsedPlan['skipped']): Block[] {
  const read = headers.map((header) => ({ ...nameOnlyMatch(header.name, userExercises), heading: /^\s*#|:\s*$/.test(stripComment(lines[header.line - 1]!).text) }))
  if (!read.some(({ match }) => isExercise(match))) return headers.map((header) => ({ header, exercises: [], overflow: [] }))
  const blocks: Block[] = []
  headers.forEach((header, index) => {
    const { match, typo, heading } = read[index]!
    const next = read[index + 1]
    const exerciseFollows = Boolean(next && isExercise(next.match))
    const source = lines[header.line - 1]!
    const opens = !index || !lines[header.line - 2]?.trim()
    // "Squat:" names a day only above plain exercise lines; "Squat: / Bench press: / Deadlift:" is one day of three.
    const day = heading
      ? !isExercise(match) || (exerciseFollows && !next!.heading)
      : !isExercise(match) && (CALENDAR.test(header.name.replace(/[\s\d.:#-]+.*$/, ''))
        || (splitDay(header.name) && exerciseFollows)
        || (match.status === 'unknown' && opens && !typo))
    if (day) {
      blocks.push({ header, exercises: [], overflow: [] })
      return
    }
    if (!blocks.length) blocks.push({ header: null, exercises: [], overflow: [] })
    const block = blocks.at(-1)!
    if (block.exercises.length >= MAX_SESSION_EXERCISES) {
      skipped.push({ line: header.line, source, reason: 'tooManyExercises' })
      return
    }
    block.exercises.push({ line: header.line, source, name: header.name, note: null, sets: 4, targetReps: 8, targetWeight: 0,
      simplified: false, match, duplicate: false, check: source.trim() })
  })
  return blocks
}

// A weight without a unit is in the user's units: "Squat 3x5 225" from a pounds user is 225 lb.
export function parsePlanText(text: string, userExercises: MatchCandidate[] = [], units: WeightUnits = 'kg'): ParsedPlan {
  const lines = text.replace(/\r/g, '').split('\n')
  const marked = unitMarks(lines.join('\n')).split('\n')
  const skipped: ParsedPlan['skipped'] = []
  const blocks: { header: { name: string; line: number } | null; exercises: ParsedExercise[]; overflow: number[] }[] = []
  const groupsOf = new Map<ParsedExercise, SetGroup[]>()
  const linesOf = new Map<ParsedExercise, { line: number; source: string }[]>()
  let lastLine = 0
  let shared: ParsedExercise | null = null
  let pendingCheck: string | null = null
  let dropping: { line: number; reason: SkipReason } | null = null
  let timed = false
  const known = knownNames(userExercises)

  const table: TableState = { columns: null, unit: null, tabs: false }
  lines.forEach((raw, index) => {
    const line = index + 1
    const row = tableRow(marked[index]!, table, units, (offset) => marked[index + offset])
    // What the preview shows for a row to check: table cells are set apart by tabs, which do not show.
    const written = raw.trim().replace(/\s*\t\s*/g, '  ')
    if (row?.skip || row?.unread) {
      skipped.push({ line, source: raw, reason: row.skip ? 'comment' : row.unread || 'outOfRange' })
      return
    }
    // A sheet may repeat the day in every row.
    if (row?.day && blocks.at(-1)?.header?.name !== headerName(row.day)) blocks.push({ header: { name: headerName(row.day), line }, exercises: [], overflow: [] })
    const { text: uncommented, comment } = row ? { text: row.text, comment: false } : stripComment(marked[index]!)
    const plain = plainSets(cleanLead(uncommented))
    const cleaned = plain.text
    if (!cleaned) {
      if (comment) skipped.push({ line, source: raw, reason: 'comment' })
      return
    }
    if (SHARE_NOTE.test(cleanLead(uncommented))) {
      skipped.push({ line, source: raw, reason: 'comment' })
      return
    }
    const previousLine = lastLine
    lastLine = line
    const set = cleanLead(uncommented).match(SET_LINE)
    if (set) {
      const block = blocks.at(-1)
      const chained = shared !== null && linesOf.get(shared)!.at(-1)!.line === previousLine
      const opens = !chained && Boolean(block?.header) && !block!.exercises.length && block!.header!.line === previousLine
      // A set line that is not kept stays part of its exercise, so the set lines after it still belong there.
      const pass = (reason: SkipReason) => {
        skipped.push({ line, source: raw, reason })
        lastLine = previousLine
        if (reason === 'warmUp') return
        if (chained) shared!.check ??= raw.trim()
        else if (opens) pendingCheck ??= raw.trim()
      }
      if (dropping?.line === previousLine) {
        skipped.push({ line, source: raw, reason: dropping.reason })
        dropping.line = line
        return
      }
      if (set[1] || WARM_UP_NAME.test(set[5] ?? '')) return pass('warmUp')
      if ((chained || opens) && MEASURE_START.test(cleanLead(uncommented).replace(SET_START, ''))) {
        timed = true
        if (chained) return pass('measured')
        const { line: nameLine } = blocks.pop()!.header!
        for (const entry of [nameLine, line]) skipped.push({ line: entry, source: lines[entry - 1]!, reason: 'measured' })
        dropping = { line, reason: 'measured' }
        return
      }
      const pounds = set[3] ? set[3].toLowerCase().startsWith('l') : units === 'lbs'
      const group: SetGroup = { sets: 1, reps: Number(set[4]), weight: set[2] ? round2(number(set[2]) * (pounds ? LB_KG : 1)) : 0, written: true }
      const odd = /\S/.test(set[5] ?? '')
      if ((chained || opens) && (group.reps > MAX_SET_REPS || group.weight! > MAX_SET_WEIGHT_KG)) return pass('outOfRange')
      if (chained) {
        const all = [...groupsOf.get(shared!)!, group]
        const merged = fold(all)
        if (merged.sets > MAX_PLAN_SETS) return pass('outOfRange')
        if (odd) shared!.check ??= raw.trim()
        groupsOf.set(shared!, all)
        linesOf.get(shared!)!.push({ line, source: raw })
        Object.assign(shared!, { sets: merged.sets, targetReps: merged.reps, targetWeight: merged.weight, simplified: merged.simplified })
        return
      }
      if (opens) {
        const { name, line: nameLine } = block!.header!
        blocks.pop()
        if (!blocks.length) blocks.push({ header: null, exercises: [], overflow: [] })
        const host = blocks.at(-1)!
        if (host.exercises.length >= MAX_SESSION_EXERCISES) {
          for (const entry of [nameLine, line]) skipped.push({ line: entry, source: lines[entry - 1]!, reason: 'tooManyExercises' })
          dropping = { line, reason: 'tooManyExercises' }
          return
        }
        const match = matchExerciseName(name, userExercises)
        const guessed = odd || (match.status === 'matched' && match.otherEquipment) ? raw.trim() : null
        shared = { line: nameLine, source: lines[nameLine - 1]!, name, note: null, sets: 1, targetReps: group.reps, targetWeight: group.weight!,
          simplified: false, match, duplicate: false, check: pendingCheck ?? guessed }
        pendingCheck = null
        host.exercises.push(shared)
        groupsOf.set(shared, [group])
        linesOf.set(shared, [{ line: nameLine, source: shared.source }, { line, source: raw }])
        return
      }
    }
    pendingCheck = null
    const parts = lineParts(uncommented, userExercises, known)
    // A weight without a unit follows the one unit the line uses; when that is not the user's own, the row asks for a look.
    const unitsIn = (written: string) => new Set([...written.matchAll(/\d\s*(kg|lbs?)(?![a-z])/gi)].map(([, unit]) => (unit!.toLowerCase() === 'kg' ? 'kg' as const : 'lb' as const)))
    const lineUnits = unitsIn(uncommented)
    const own = units === 'lbs' ? 'lb' : 'kg'
    const unit = lineUnits.size === 1 ? [...lineUnits][0]! : own
    for (const part of parts) {
      if (part.day) blocks.push({ header: { name: headerName(part.day), line }, exercises: [], overflow: [] })
      const whole = parts.length === 1 && !part.day
      readPart({ line, source: whole ? raw : part.text, written: whole ? written : part.text, check: Boolean(row?.check) || part.check, inline: !whole, unit, borrowed: unit !== own && !unitsIn(part.text).size },
        whole ? plain : plainSets(cleanLead(part.text)))
    }
  })

  function readPart({ line, source, written, check: guessed, inline, unit, borrowed }: { line: number; source: string; written: string; check: boolean; inline: boolean; unit: 'kg' | 'lb'; borrowed: boolean }, plain: ReturnType<typeof plainSets>) {
    const cleaned = plain.text
    const first = cleaned.match(GROUP)
    const noteLine = !first && NOTE_LINE.test(cleaned)
    const title = cleaned.slice(0, first?.index)
    const timedTitle = first && (MEASURED_NAME.test(title) || /\b(?:plank|deska)\b.*\b(?:na czas|for time)\b/i.test(title))
    const timedList = first?.[4] !== undefined && UNIT_START.test(cleaned.slice(first.index! + first[0].length))
    if (!noteLine && (plain.measured || timedList || (timedTitle && !isOwnName(title, userExercises)))) {
      timed = true
      skipped.push({ line, source, reason: WARM_UP_NAME.test(cleaned) ? 'warmUp' : 'measured' })
      return
    }
    if (!first) {
      if (noteLine) skipped.push({ line, source, reason: 'comment' })
      else if (measuredExercise(cleaned, userExercises)) skipped.push({ line, source, reason: 'measured' })
      else if (inline) skipped.push({ line, source, reason: 'outOfRange' })
      else blocks.push({ header: { name: headerName(cleaned) || `Day ${blocks.length + 1}`, line }, exercises: [], overflow: [] })
      return
    }
    let before = cleaned.slice(0, first.index).replace(/[\s:–—,-]+$/, '').trim()
    let rest = cleaned.slice(first.index)
    // "Squat 100kg 3x5", and "Bench press 60 kg x 8 x 4" where the weight comes first and the sets last.
    const lead = before.match(/^(.*?)[\s:–—,@-]*(\d+(?:[.,]\d+)?\s*(?:kg|lbs?))(?:\s*([x×*]))?$/i)
    if (lead) {
      const group = lead[3] && first[3] === undefined && /^\d+$/.test(first[2] ?? '') ? `${first[2]}x${first[1]}` : first[0]
      rest = `${group} ${lead[2]}${rest.slice(first[0].length)}`
      before = lead[1]!
    }
    // "A: Squat 3x5" labels the exercise.
    before = before.replace(/^[a-e]\s*[:)]\s*(?=\S)/i, '')
    if (first[4] !== undefined && (CALENDAR.test(before)
      || (!before && rest.trim() === first[0] && first[4].split('/').length === 2))) {
      blocks.push({ header: { name: headerName(cleaned), line }, exercises: [], overflow: [] })
      return
    }
    // "Squat 60 3x8", "DB row 18 per hand 3x10": a bare number before the sets is the weight, unless another one is written.
    // It may count something else ("Leg press 45"), so the row asks for a look.
    const bare = lead || isOwnName(before, userExercises) || WRITTEN_WEIGHT.test(rest.slice(first[0].length)) ? null : before.match(LEAD_WEIGHT)
    const counts = Boolean(bare && NOT_WEIGHT.test(bare[1]!))
    if (bare && !counts) {
      rest = `${first[0]} ${bare[2]}${bare[3] ? ` ${bare[3]}` : ''}${rest.slice(first[0].length)}`
      before = bare[1]!
    }
    const parsed = parseSets(rest, unit)!
    let name = (before || parsed.leftover).slice(0, MAX_NAME_LENGTH)
    const note = before ? parsed.leftover || null : null
    let { groups, check } = parsed
    if (plain.guessed || guessed || (bare && !/kg|lb/i.test(bare[2]!))) check = true
    if (WARM_UP_NAME.test(name) || WARM_UP_NOTE.test(note ?? '')) {
      // "Squat warm up 2x5 then 3x5 100kg": the sets after "then" are working sets.
      const working = WARM_UP_NAME.test(name) ? rest.split(/\b(?:then|potem|nast[eę]pnie|working|robocze)\b/i)[1] : undefined
      const after = working === undefined ? null : parseSets(working, unit)
      if (!after) {
        skipped.push({ line, source, reason: 'warmUp' })
        return
      }
      groups = after.groups
      name = name.replace(new RegExp(WARM_UP, 'gi'), ' ').replace(/\s+/g, ' ').trim()
      check = true
    }
    const match = matchExerciseName(name, userExercises)
    // "T1", "A2" label the exercise; any other number left in the name was not read.
    if (match.status === 'matched' && /\d/.test((match.variant ?? '').replace(/\b[a-z]\d\b/gi, ''))) check = true
    if (match.status === 'matched' && match.otherEquipment) check = true
    const { sets, reps, weight, simplified } = fold(groups)
    if (borrowed && weight > 0) check = true
    if (!name || sets < 1 || sets > MAX_PLAN_SETS || reps > MAX_SET_REPS || weight > MAX_SET_WEIGHT_KG) {
      skipped.push({ line, source, reason: 'outOfRange' })
      return
    }
    if (!blocks.length) blocks.push({ header: null, exercises: [], overflow: [] })
    const block = blocks.at(-1)!
    // The same exercise on the next line: a clearly lighter line first is its warm-up, anything else is more sets of it.
    const previous = block.exercises.at(-1)
    const same = previous && previous.match.status === 'matched' && match.status === 'matched'
      && previous.match.exercise.exerciseId === match.exercise.exerciseId && previous.match.exercise.exerciseSource === match.exercise.exerciseSource
      && previous.match.variant === match.variant && previous.match.via !== 'typo' && match.via !== 'typo'
    if (same && previous.targetWeight > 0 && previous.targetWeight < weight * 0.8) {
      for (const dropped of linesOf.get(previous)!) skipped.push({ ...dropped, reason: 'warmUp' })
      block.exercises.pop()
    } else if (same) {
      const all = [...groupsOf.get(previous)!, ...groups]
      const merged = fold(all)
      if (merged.sets <= MAX_PLAN_SETS) {
        groupsOf.set(previous, all)
        linesOf.get(previous)!.push({ line, source })
        Object.assign(previous, { sets: merged.sets, targetReps: merged.reps, targetWeight: merged.weight, simplified: true, check: previous.check ?? (check ? written : null) })
        return
      }
    }
    if (block.exercises.length >= MAX_SESSION_EXERCISES) {
      skipped.push({ line, source, reason: 'tooManyExercises' })
      return
    }
    const exercise: ParsedExercise = { line, source, name, note, sets, targetReps: reps, targetWeight: weight, simplified, match, duplicate: false, check: check ? written : null }
    groupsOf.set(exercise, groups)
    linesOf.set(exercise, [{ line, source }])
    block.exercises.push(exercise)
  }

  // Only when nothing with numbers was seen: a rejected set or table line means the text is not a list of names.
  if (!timed && blocks.length && blocks.every((block) => block.header && !block.exercises.length)
    && !skipped.some((entry) => entry.reason === 'warmUp' || entry.reason === 'outOfRange' || entry.reason === 'tooManyExercises')) {
    blocks.splice(0, blocks.length, ...namesOnly(blocks.map((block) => block.header!), lines, userExercises, skipped))
  }
  // Two headers before the first exercise: the first one names the plan.
  let planName: string | null = null
  if (blocks.length >= 2 && blocks[0]!.header && !blocks[0]!.exercises.length && blocks[1]!.header) {
    planName = blocks.shift()!.header!.name
  }
  const days: ParsedDay[] = []
  for (const block of blocks) {
    if (!block.exercises.length) {
      skipped.push({ line: block.header!.line, source: lines[block.header!.line - 1]!, reason: 'emptyDay' })
      continue
    }
    if (days.length >= MAX_PLAN_DAYS) {
      if (block.header) skipped.push({ line: block.header.line, source: lines[block.header.line - 1]!, reason: 'tooManyDays' })
      for (const exercise of block.exercises) skipped.push({ line: exercise.line, source: exercise.source, reason: 'tooManyDays' })
      continue
    }
    const seen = new Set<string>()
    for (const exercise of block.exercises) {
      if (exercise.match.status !== 'matched') continue
      const key = `${exercise.match.exercise.exerciseSource}:${exercise.match.exercise.exerciseId}`
      exercise.duplicate = seen.has(key)
      seen.add(key)
    }
    days.push({ name: block.header?.name ?? `Day ${days.length + 1}`, line: block.header?.line ?? null, exercises: block.exercises })
  }
  skipped.sort((a, b) => a.line - b.line)
  return { name: planName, days, skipped }
}

export interface PlanTextExercise { name: string; sets: number; targetReps: number; targetWeight: number }
export interface PlanTextInput { name: string; days: { name: string; exercises: PlanTextExercise[] }[] }

export function planToText(plan: PlanTextInput, units: WeightUnits = 'kg'): string {
  const weightText = (kg: number) => String(units === 'lbs' ? kgToDisplayWeight(kg, units) : round2(kg))
  const days = plan.days.map((day) => [
    day.name,
    ...day.exercises.map((exercise) => `${exercise.name} ${exercise.sets}x${exercise.targetReps}${exercise.targetWeight > 0 ? ` @${weightText(exercise.targetWeight)} ${units}` : ''}`),
  ].join('\n'))
  return [plan.name, ...days].join('\n\n')
}

export interface ResolvedPlanExercise extends ExerciseRef { sets: number; targetReps: number; targetWeight: number }
// The plan ready for `/api/save-template`, or null while a line still needs the user.
export function resolvedPlan(parsed: ParsedPlan, fallbackName = 'Pasted plan'): { name: string; days: { name: string; exercises: ResolvedPlanExercise[] }[] } | null {
  if (!parsed.days.length) return null
  const days = parsed.days.map((day) => ({
    name: day.name,
    exercises: day.exercises.flatMap((exercise) => (exercise.match.status === 'matched' && !exercise.duplicate
      ? [{ ...exercise.match.exercise, sets: exercise.sets, targetReps: exercise.targetReps, targetWeight: exercise.targetWeight }]
      : [])),
  }))
  const open = parsed.days.some((day) => day.exercises.some((exercise) => exercise.match.status !== 'matched' || exercise.duplicate))
  return open ? null : { name: parsed.name ?? fallbackName, days }
}
