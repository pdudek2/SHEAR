import { expect, it } from 'vitest'
import { exercises } from '../../../data/exercises'
import { libraryRows, planAvailability, dayOptions, similarExercises } from '../library'

it('keeps global and personal ids distinct across active plans, search and recent lifts', () => {
  const item = exercises.find(e => e.id === 'bench-press')!
  expect(similarExercises(item, 'global').some(row => row.id === item.id)).toBe(false)
  expect(similarExercises(item, 'user')[0]).toBe(item)
  const custom = { ...item, name: 'My Bench', aliases: [] }
  expect(dayOptions([custom], 'chest','barbell','My Bench')).toMatchObject([{ exerciseId:item.id, source:'user' }])
  expect(dayOptions([], 'chest','barbell','wyciskanie').some(row => row.exerciseId === item.id)).toBe(true)
  expect(dayOptions([custom], 'chest','machine','My Bench')).toEqual([])
  const plan = (source: string) => ({ days: [{ exercises: [{ exerciseId:item.id, exerciseSource:source }] }] })
  const history = [...plan('user').days, ...plan('user').days, ...plan('global').days]
  const active = (source?: string) => libraryRows([item], [custom], source ? plan(source) : undefined, history, 'Active plan', 'all','all','').list
  expect(active('user').map(r => r.name)).toEqual(['My Bench'])
  expect(active('global').map(r => r.name)).toEqual([item.name])
  expect(active()).toEqual([])
  const catalog = libraryRows([item], [custom, { ...custom, id: 'raised', name: 'Élévation' }], undefined, history, 'All', 'all', 'all', '')
  expect(catalog.list.map(r => r.name)).toEqual([item.name, 'Élévation', 'My Bench'])
  expect(catalog.recent.map(r => r.name)).toEqual(['My Bench',item.name])
  expect(libraryRows([item],[],undefined,[],'All','chest','barbell','wyciskanie').list).toHaveLength(1)
})

it('shows a cached active plan offline and never treats an incomplete result as empty', () => {
  expect(planAvailability(true,true,false)).toBe('cached')
  expect(planAvailability(true,true,true)).toBe('cached')
  expect(planAvailability(false,true,false)).toBe('error')
  expect(planAvailability(false,false,true)).toBe('error')
  expect(planAvailability(false,false,false)).toBe('empty')
})
