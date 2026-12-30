export type Category = 'chest' | 'back' | 'legs' | 'shoulders' | 'arms' | 'core' | 'cardio'
export type Equipment = 'barbell' | 'dumbbell' | 'cable' | 'machine' | 'bodyweight' | 'kettlebell'
export type MuscleGroup =
  | 'chest' | 'back' | 'quads' | 'hamstrings' | 'glutes' | 'adductors'
  | 'shoulders' | 'triceps' | 'biceps' | 'forearms' | 'core' | 'calves'

export interface Exercise {
  id: string
  name: string
  category: Category
  equipment: Equipment
  muscles: MuscleGroup[]
  // Other names, Polish and English, used only to recognise pasted text and in search; the UI shows `name`.
  aliases?: readonly string[]
}

export const exercises: Exercise[] = [
  { id: 'bench-press', name: 'Bench Press', category: 'chest', equipment: 'barbell', muscles: ['chest', 'triceps', 'shoulders'], aliases: ['wyciskanie na ławce', 'wyciskanie na ławce płaskiej', 'wyciskanie sztangi na ławce', 'wyciskanie sztangi na ławce płaskiej', 'wyciskanie sztangi leżąc', 'wyciskanie leżąc', 'wyciskanie szeroko', 'wyciskanie szerokim chwytem', 'barbell bench press', 'flat bench press', 'bench', 'ławka', 'ławka płaska', 'ławka sztanga'] },
  { id: 'incline-bench', name: 'Incline Bench Press', category: 'chest', equipment: 'barbell', muscles: ['chest', 'shoulders'], aliases: ['wyciskanie na skosie', 'wyciskanie na ławce skośnej', 'wyciskanie sztangi na skosie', 'incline barbell press', 'incline press', 'ławka skośna', 'ławka skos', 'skos'] },
  { id: 'db-bench-press', name: 'Dumbbell Bench Press', category: 'chest', equipment: 'dumbbell', muscles: ['chest', 'triceps', 'shoulders'], aliases: ['wyciskanie hantli', 'wyciskanie hantli na ławce', 'wyciskanie hantli leżąc', 'db bench press', 'dumbbell press', 'ławka hantle', 'ławka hantlami', 'ławka z hantlami'] },
  { id: 'incline-db-press', name: 'Incline Dumbbell Press', category: 'chest', equipment: 'dumbbell', muscles: ['chest', 'shoulders'], aliases: ['wyciskanie hantli na skosie', 'wyciskanie hantli na ławce skośnej', 'incline db press', 'incline dumbbell bench press', 'ławka skośna hantle', 'ławka skos hantle', 'skos hantle'] },
  { id: 'decline-bench', name: 'Decline Bench Press', category: 'chest', equipment: 'barbell', muscles: ['chest', 'triceps'], aliases: ['wyciskanie na skosie ujemnym', 'wyciskanie na ławce ujemnej', 'decline press', 'ławka ujemna'] },
  { id: 'chest-press', name: 'Machine Chest Press', category: 'chest', equipment: 'machine', muscles: ['chest', 'triceps', 'shoulders'], aliases: ['wyciskanie na maszynie', 'maszyna do wyciskania', 'chest press', 'machine press'] },
  { id: 'db-fly', name: 'Dumbbell Fly', category: 'chest', equipment: 'dumbbell', muscles: ['chest'], aliases: ['rozpiętki', 'rozpiętki z hantlami', 'rozpiętki hantlami', 'dumbbell flyes', 'flyes'] },
  { id: 'pec-deck', name: 'Pec Deck', category: 'chest', equipment: 'machine', muscles: ['chest'], aliases: ['butterfly', 'motylek', 'rozpiętki na maszynie', 'machine fly', 'pec fly'] },
  { id: 'cable-crossover', name: 'Cable Crossover', category: 'chest', equipment: 'cable', muscles: ['chest'], aliases: ['krzyżowanie linek', 'krzyżowanie linek wyciągu', 'rozpiętki na wyciągu', 'brama', 'cable fly'] },
  { id: 'dips', name: 'Dips', category: 'chest', equipment: 'bodyweight', muscles: ['chest', 'triceps', 'shoulders'], aliases: ['dipy', 'pompki na poręczach', 'poręcze', 'dip', 'chest dips'] },
  { id: 'db-pullover', name: 'Dumbbell Pullover', category: 'chest', equipment: 'dumbbell', muscles: ['chest', 'back'], aliases: ['przenoszenie hantla za głowę', 'przenoszenie hantli za głowę', 'pullover'] },
  { id: 'push-up', name: 'Push-up', category: 'chest', equipment: 'bodyweight', muscles: ['chest', 'triceps'], aliases: ['pompki', 'pompka', 'push ups', 'pushup', 'pushups'] },

  { id: 'deadlift', name: 'Deadlift', category: 'back', equipment: 'barbell', muscles: ['back', 'glutes', 'hamstrings'], aliases: ['martwy ciąg', 'martwy ciąg klasyczny', 'martwy', 'deadlifts', 'conventional deadlift'] },
  { id: 'pull-up', name: 'Pull-up', category: 'back', equipment: 'bodyweight', muscles: ['back', 'biceps'], aliases: ['podciąganie', 'podciąganie na drążku', 'podciąganie nachwytem', 'pull ups', 'pullup', 'pullups'] },
  { id: 'chin-up', name: 'Chin-up', category: 'back', equipment: 'bodyweight', muscles: ['back', 'biceps'], aliases: ['podciąganie podchwytem', 'chin ups', 'chinup', 'chinups'] },
  { id: 'assisted-pull-up', name: 'Assisted Pull-up', category: 'back', equipment: 'machine', muscles: ['back', 'biceps'], aliases: ['podciąganie z asystą', 'podciąganie na maszynie', 'assisted pullup', 'assisted pull ups'] },
  { id: 'barbell-row', name: 'Barbell Row', category: 'back', equipment: 'barbell', muscles: ['back', 'biceps'], aliases: ['wiosłowanie sztangą', 'wiosłowanie sztangą w opadzie', 'wiosłowanie w opadzie', 'bent over row', 'barbell rows', 'wiosło sztangą'] },
  { id: 't-bar-row', name: 'T-Bar Row', category: 'back', equipment: 'barbell', muscles: ['back', 'biceps'], aliases: ['wiosłowanie t bar', 'wiosłowanie końcem sztangi', 'tbar row', 'wiosło t bar'] },
  { id: 'lat-pulldown', name: 'Lat Pulldown', category: 'back', equipment: 'cable', muscles: ['back', 'biceps'], aliases: ['ściąganie drążka', 'ściąganie drążka wyciągu', 'ściąganie drążka do klatki', 'ściąganie wyciągu górnego', 'ściąganie drążka wyciągu górnego', 'pulldown', 'lat pull down'] },
  { id: 'straight-arm-pulldown', name: 'Straight-Arm Pulldown', category: 'back', equipment: 'cable', muscles: ['back'], aliases: ['ściąganie prostymi ramionami', 'ściąganie drążka prostymi rękami', 'pullover na wyciągu'] },
  { id: 'seated-cable-row', name: 'Seated Cable Row', category: 'back', equipment: 'cable', muscles: ['back', 'biceps'], aliases: ['wiosłowanie na wyciągu', 'wiosłowanie na wyciągu dolnym', 'wiosłowanie siedząc', 'przyciąganie linki wyciągu dolnego', 'cable row', 'low row', 'wiosło na wyciągu', 'wiosło wyciąg'] },
  { id: 'machine-row', name: 'Machine Row', category: 'back', equipment: 'machine', muscles: ['back', 'biceps'], aliases: ['wiosłowanie na maszynie', 'hammer row', 'chest supported row', 'wiosło na maszynie', 'wiosło maszyna'] },
  { id: 'db-row', name: 'Dumbbell Row', category: 'back', equipment: 'dumbbell', muscles: ['back', 'biceps'], aliases: ['wiosłowanie hantlem', 'wiosłowanie hantlą', 'wiosłowanie hantlami', 'one arm row', 'dumbbell rows', 'wiosło hantlem', 'wiosło hantlą', 'wiosło hantlami', 'wiosło hantle'] },
  { id: 'back-extension', name: 'Back Extension', category: 'back', equipment: 'bodyweight', muscles: ['back', 'glutes', 'hamstrings'], aliases: ['prostowanie tułowia', 'wyprosty tułowia', 'ławka rzymska', 'rzymska ławka', 'hiperekstensje', 'hyperextension', 'back extensions'] },
  { id: 'shrug', name: 'Shrug', category: 'back', equipment: 'dumbbell', muscles: ['back'], aliases: ['szrugsy', 'wzruszanie ramion', 'wzruszanie ramionami', 'shrugs'] },

  { id: 'squat', name: 'Squat', category: 'legs', equipment: 'barbell', muscles: ['quads', 'glutes'], aliases: ['przysiad', 'przysiady', 'przysiad ze sztangą', 'przysiad tylny', 'back squat', 'squats'] },
  { id: 'front-squat', name: 'Front Squat', category: 'legs', equipment: 'barbell', muscles: ['quads', 'glutes', 'core'], aliases: ['przysiad przedni', 'przysiady przednie', 'front squats'] },
  { id: 'hack-squat', name: 'Hack Squat', category: 'legs', equipment: 'machine', muscles: ['quads', 'glutes'], aliases: ['hack przysiad', 'przysiad hack', 'przysiad na maszynie', 'hack'] },
  { id: 'goblet-squat', name: 'Goblet Squat', category: 'legs', equipment: 'dumbbell', muscles: ['quads', 'glutes'], aliases: ['przysiad goblet', 'przysiad z hantlem', 'goblet'] },
  { id: 'bulgarian-split-squat', name: 'Bulgarian Split Squat', category: 'legs', equipment: 'dumbbell', muscles: ['quads', 'glutes'], aliases: ['przysiad bułgarski', 'przysiady bułgarskie', 'bułgarskie', 'split squat', 'bulgarian'] },
  { id: 'romanian-dl', name: 'Romanian Deadlift', category: 'legs', equipment: 'barbell', muscles: ['hamstrings', 'glutes'], aliases: ['martwy ciąg rumuński', 'martwy rumuński', 'rumuński martwy ciąg', 'rdl', 'romanian deadlifts'] },
  { id: 'sumo-deadlift', name: 'Sumo Deadlift', category: 'legs', equipment: 'barbell', muscles: ['glutes', 'hamstrings', 'quads', 'adductors'], aliases: ['martwy ciąg sumo', 'sumo'] },
  { id: 'good-morning', name: 'Good Morning', category: 'legs', equipment: 'barbell', muscles: ['hamstrings', 'back'], aliases: ['dzień dobry', 'skłony ze sztangą', 'good mornings'] },
  { id: 'hip-thrust', name: 'Hip Thrust', category: 'legs', equipment: 'barbell', muscles: ['glutes', 'hamstrings'], aliases: ['hip thrusty', 'wypychanie bioder', 'unoszenie bioder ze sztangą', 'barbell hip thrust'] },
  { id: 'leg-press', name: 'Leg Press', category: 'legs', equipment: 'machine', muscles: ['quads', 'glutes'], aliases: ['suwnica', 'wypychanie nóg', 'wypychanie na suwnicy', 'wypychanie nóg na suwnicy', 'wyciskanie nóg', 'wyciskanie nóg na suwnicy', 'prasa'] },
  { id: 'leg-curl', name: 'Leg Curl', category: 'legs', equipment: 'machine', muscles: ['hamstrings'], aliases: ['uginanie nóg', 'uginanie nóg leżąc', 'uginanie nóg na maszynie', 'leg curls', 'lying leg curl'] },
  { id: 'seated-leg-curl', name: 'Seated Leg Curl', category: 'legs', equipment: 'machine', muscles: ['hamstrings'], aliases: ['uginanie nóg siedząc', 'seated leg curls'] },
  { id: 'leg-extension', name: 'Leg Extension', category: 'legs', equipment: 'machine', muscles: ['quads'], aliases: ['prostowanie nóg', 'prostowanie nóg na maszynie', 'wyprosty nóg', 'leg extensions'] },
  { id: 'hip-adduction', name: 'Hip Adduction', category: 'legs', equipment: 'machine', muscles: ['adductors'], aliases: ['przywodzenie', 'przywodzenie nóg', 'przywodzenie ud', 'przywodziciele na maszynie', 'maszyna przywodziciele', 'adductor machine', 'hip adductor'] },
  { id: 'hip-abduction', name: 'Hip Abduction', category: 'legs', equipment: 'machine', muscles: ['glutes'], aliases: ['odwodzenie', 'odwodzenie nóg', 'odwodzenie ud', 'odwodziciele na maszynie', 'maszyna odwodziciele', 'abductor machine', 'hip abductor'] },
  { id: 'lunge', name: 'Lunge', category: 'legs', equipment: 'dumbbell', muscles: ['quads', 'glutes'], aliases: ['wykroki', 'wypady', 'wykroki z hantlami', 'lunges', 'walking lunge'] },
  { id: 'step-up', name: 'Step-up', category: 'legs', equipment: 'dumbbell', muscles: ['quads', 'glutes'], aliases: ['wejścia na skrzynię', 'wchodzenie na skrzynię', 'wejścia na ławkę', 'step ups'] },
  { id: 'calf-raise', name: 'Calf Raise', category: 'legs', equipment: 'machine', muscles: ['calves'], aliases: ['wspięcia na palce', 'wspięcia na palce stojąc', 'wspięcia', 'łydki stojąc', 'łydki na stojąco', 'standing calf raise', 'calf raises'] },
  { id: 'seated-calf-raise', name: 'Seated Calf Raise', category: 'legs', equipment: 'machine', muscles: ['calves'], aliases: ['wspięcia na palce siedząc', 'łydki siedząc', 'łydki na siedząco', 'seated calf raises'] },
  { id: 'kettlebell-swing', name: 'Kettlebell Swing', category: 'legs', equipment: 'kettlebell', muscles: ['glutes', 'hamstrings'], aliases: ['swing', 'swingi', 'wymachy kettlebell', 'kb swing', 'kettlebell swings'] },

  { id: 'ohp', name: 'Overhead Press', category: 'shoulders', equipment: 'barbell', muscles: ['shoulders', 'triceps'], aliases: ['ohp', 'wyciskanie żołnierskie', 'wyciskanie sztangi nad głowę', 'wyciskanie nad głowę', 'military press'] },
  { id: 'db-shoulder-press', name: 'Dumbbell Shoulder Press', category: 'shoulders', equipment: 'dumbbell', muscles: ['shoulders', 'triceps'], aliases: ['wyciskanie hantli nad głowę', 'wyciskanie hantli siedząc', 'db shoulder press', 'seated dumbbell press'] },
  { id: 'machine-shoulder-press', name: 'Machine Shoulder Press', category: 'shoulders', equipment: 'machine', muscles: ['shoulders', 'triceps'], aliases: ['wyciskanie nad głowę na maszynie', 'shoulder press machine', 'shoulder press'] },
  { id: 'arnold-press', name: 'Arnold Press', category: 'shoulders', equipment: 'dumbbell', muscles: ['shoulders', 'triceps'], aliases: ['arnoldki', 'wyciskanie arnolda'] },
  { id: 'db-lateral-raise', name: 'Lateral Raise', category: 'shoulders', equipment: 'dumbbell', muscles: ['shoulders'], aliases: ['wznosy bokiem', 'barki bokiem', 'wznosy hantli bokiem', 'unoszenie ramion bokiem', 'unoszenie hantli bokiem', 'lateral raises', 'side raise', 'dumbbell lateral raise'] },
  { id: 'cable-lateral-raise', name: 'Cable Lateral Raise', category: 'shoulders', equipment: 'cable', muscles: ['shoulders'], aliases: ['wznosy bokiem na wyciągu', 'unoszenie ramion bokiem na wyciągu', 'cable lateral raises'] },
  { id: 'front-raise', name: 'Front Raise', category: 'shoulders', equipment: 'dumbbell', muscles: ['shoulders'], aliases: ['wznosy przodem', 'unoszenie ramion przodem', 'unoszenie hantli przodem', 'front raises'] },
  { id: 'reverse-fly', name: 'Reverse Fly', category: 'shoulders', equipment: 'dumbbell', muscles: ['shoulders', 'back'], aliases: ['odwrotne rozpiętki', 'rozpiętki w opadzie', 'wznosy w opadzie', 'reverse flyes', 'rear delt fly'] },
  { id: 'reverse-pec-deck', name: 'Reverse Pec Deck', category: 'shoulders', equipment: 'machine', muscles: ['shoulders', 'back'], aliases: ['odwrotny butterfly', 'odwrotne rozpiętki na maszynie', 'reverse butterfly', 'rear delt machine'] },
  { id: 'face-pull', name: 'Face Pull', category: 'shoulders', equipment: 'cable', muscles: ['shoulders', 'back'], aliases: ['face pulle', 'przyciąganie liny do twarzy', 'face pulls'] },
  { id: 'upright-row', name: 'Upright Row', category: 'shoulders', equipment: 'barbell', muscles: ['shoulders'], aliases: ['podciąganie sztangi wzdłuż tułowia', 'wiosłowanie stojąc', 'upright rows'] },

  { id: 'barbell-curl', name: 'Barbell Curl', category: 'arms', equipment: 'barbell', muscles: ['biceps'], aliases: ['uginanie ramion ze sztangą', 'uginanie ze sztangą', 'biceps ze sztangą', 'barbell curls'] },
  { id: 'db-curl', name: 'Dumbbell Curl', category: 'arms', equipment: 'dumbbell', muscles: ['biceps'], aliases: ['uginanie ramion z hantlami', 'uginanie z hantlami', 'uginanie hantli', 'biceps z hantlami', 'dumbbell curls', 'db curl'] },
  { id: 'hammer-curl', name: 'Hammer Curl', category: 'arms', equipment: 'dumbbell', muscles: ['biceps', 'forearms'], aliases: ['uginanie młotkowe', 'młotki', 'hammer curls'] },
  { id: 'incline-db-curl', name: 'Incline Dumbbell Curl', category: 'arms', equipment: 'dumbbell', muscles: ['biceps'], aliases: ['uginanie na ławce skośnej', 'uginanie hantli na skosie', 'incline curl', 'incline curls'] },
  { id: 'preacher-curl', name: 'Preacher Curl', category: 'arms', equipment: 'barbell', muscles: ['biceps'], aliases: ['modlitewnik', 'uginanie na modlitewniku', 'preacher curls'] },
  { id: 'cable-curl', name: 'Cable Curl', category: 'arms', equipment: 'cable', muscles: ['biceps'], aliases: ['uginanie na wyciągu', 'biceps na wyciągu', 'cable curls'] },
  { id: 'concentration-curl', name: 'Concentration Curl', category: 'arms', equipment: 'dumbbell', muscles: ['biceps'], aliases: ['uginanie w podporze o kolano', 'uginanie koncentryczne', 'concentration curls'] },
  { id: 'tricep-pushdown', name: 'Tricep Pushdown', category: 'arms', equipment: 'cable', muscles: ['triceps'], aliases: ['prostowanie ramion na wyciągu', 'prostowanie przedramion na wyciągu', 'triceps na wyciągu', 'triceps wyciąg', 'triceps pushdown', 'pushdown', 'rope pushdown'] },
  { id: 'skull-crusher', name: 'Skull Crusher', category: 'arms', equipment: 'barbell', muscles: ['triceps'], aliases: ['wyciskanie francuskie', 'wyciskanie francuskie leżąc', 'francuz', 'skull crushers', 'skullcrusher'] },
  { id: 'overhead-tri-ext', name: 'Overhead Tricep Extension', category: 'arms', equipment: 'dumbbell', muscles: ['triceps'], aliases: ['wyciskanie francuskie siedząc', 'prostowanie ramion nad głową', 'triceps nad głową', 'overhead triceps extension', 'overhead extension'] },
  { id: 'close-grip-bench', name: 'Close-Grip Bench Press', category: 'arms', equipment: 'barbell', muscles: ['triceps', 'chest'], aliases: ['wyciskanie wąsko', 'wyciskanie wąskim chwytem', 'close grip bench', 'ławka wąsko'] },
  { id: 'tricep-kickback', name: 'Tricep Kickback', category: 'arms', equipment: 'dumbbell', muscles: ['triceps'], aliases: ['prostowanie ramienia w opadzie', 'kickback', 'kickbacki', 'triceps kickback'] },
  { id: 'wrist-curl', name: 'Wrist Curl', category: 'arms', equipment: 'dumbbell', muscles: ['forearms'], aliases: ['uginanie nadgarstków', 'wrist curls'] },

  { id: 'plank', name: 'Plank', category: 'core', equipment: 'bodyweight', muscles: ['core'], aliases: ['deska', 'planka'] },
  { id: 'crunch', name: 'Crunch', category: 'core', equipment: 'bodyweight', muscles: ['core'], aliases: ['brzuszki', 'spięcia brzucha', 'crunches'] },
  { id: 'cable-crunch', name: 'Cable Crunch', category: 'core', equipment: 'cable', muscles: ['core'], aliases: ['allahy', 'brzuszki na wyciągu', 'spięcia na wyciągu', 'kneeling cable crunch'] },
  { id: 'hanging-leg-raise', name: 'Hanging Leg Raise', category: 'core', equipment: 'bodyweight', muscles: ['core'], aliases: ['unoszenie nóg w zwisie', 'wznosy nóg w zwisie', 'hanging leg raises'] },
  { id: 'lying-leg-raise', name: 'Lying Leg Raise', category: 'core', equipment: 'bodyweight', muscles: ['core'], aliases: ['unoszenie nóg leżąc', 'wznosy nóg leżąc', 'lying leg raises'] },
  { id: 'russian-twist', name: 'Russian Twist', category: 'core', equipment: 'bodyweight', muscles: ['core'], aliases: ['skręty rosyjskie', 'russian twists'] },
  { id: 'ab-wheel', name: 'Ab Wheel Rollout', category: 'core', equipment: 'bodyweight', muscles: ['core'], aliases: ['kółko', 'kółko do brzucha', 'ab rollout', 'ab wheel'] },
  { id: 'farmer-walk', name: "Farmer's Walk", category: 'core', equipment: 'dumbbell', muscles: ['forearms', 'core'], aliases: ['spacer farmera', 'chód farmera', 'farmer walk', 'farmers carry'] },

  { id: 'treadmill', name: 'Treadmill', category: 'cardio', equipment: 'machine', muscles: [], aliases: ['bieżnia', 'bieg na bieżni', 'running'] },
  { id: 'stationary-bike', name: 'Stationary Bike', category: 'cardio', equipment: 'machine', muscles: [], aliases: ['rower', 'rowerek', 'rower stacjonarny', 'spinning', 'bike'] },
  { id: 'elliptical', name: 'Elliptical', category: 'cardio', equipment: 'machine', muscles: [], aliases: ['orbitrek', 'orbitrek eliptyczny', 'cross trainer'] },
  { id: 'stair-climber', name: 'Stair Climber', category: 'cardio', equipment: 'machine', muscles: [], aliases: ['schody', 'stepper', 'stairmaster'] },
  { id: 'rowing-machine', name: 'Rowing Machine', category: 'cardio', equipment: 'machine', muscles: [], aliases: ['wioślarz', 'ergometr wioślarski', 'rowing', 'rower erg'] },
  { id: 'jump-rope', name: 'Jump Rope', category: 'cardio', equipment: 'bodyweight', muscles: [], aliases: ['skakanka', 'skakanie na skakance', 'skipping rope'] },
]

// Lower case, no Polish letters, punctuation as spaces: how pasted names and search queries are compared.
export function normalizeExerciseName(value: string): string {
  return value.toLowerCase().replace(/ł/g, 'l').normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').trim()
}

type Searchable = { name: string; aliases?: readonly string[]; muscles?: readonly string[]; category?: string; equipment?: string }

// Muscle names people type, the Polish ones in any case ending ("klatę", "łydek"), after normalizeExerciseName.
const MUSCLE_WORDS: [RegExp, MuscleGroup][] = [
  [/^(?:klat\w*|chest)$/, 'chest'], [/^plec\w*$/, 'back'], [/^(?:bark\w*|shoulders?)$/, 'shoulders'],
  [/^(?:lyd(?:k\w*|ek)|calf|calves)$/, 'calves'], [/^(?:brzuch\w*|abs|core)$/, 'core'], [/^(?:poslad\w*|odwodzi\w*|glutes?)$/, 'glutes'],
  [/^biceps\w*$/, 'biceps'], [/^triceps\w*$/, 'triceps'], [/^(?:przedrami\w*|forearms?)$/, 'forearms'],
  [/^(?:czworoglow\w*|quads?)$/, 'quads'], [/^(?:dwuglowe|hamstrings?)$/, 'hamstrings'], [/^(?:przywodzi\w*|adductors?)$/, 'adductors'],
]
export const muscleOfWord = (word: string): MuscleGroup | undefined => MUSCLE_WORDS.find(([pattern]) => pattern.test(word))?.[1]
const searchSynonym = (word: string): string | undefined => word === 'nogi' ? 'legs' : muscleOfWord(word)

function hasSearchMetadata(exercise: Searchable) {
  return Boolean(exercise.aliases || exercise.muscles || exercise.category || exercise.equipment)
}

// 0 when the name or an alias holds every word of the query, 1 when the main muscle, category or equipment complete it
// ("biceps curl", "barbell squat"), 2 when a secondary muscle does, null when a word is missing. A query of other
// scripts ("жим") is read as typed.
function exerciseRanker(query: string) {
  const words = normalizeExerciseName(query).split(' ').filter(Boolean).map(word => ({ word, synonym: searchSynonym(word) }))
  const raw = query.trim().toLowerCase()
  const holds = (text: string) => words.every(({ word, synonym }) =>
    text.includes(word) || (synonym !== undefined && text.includes(synonym)))

  return (exercise: Searchable): 0 | 1 | 2 | null => {
    if (!words.length) return !raw || exercise.name.toLowerCase().includes(raw) ? 0 : null
    const name = normalizeExerciseName(exercise.name)
    if (!hasSearchMetadata(exercise)) return holds(name) ? 0 : null
    const names = [name, ...(exercise.aliases ?? []).map(normalizeExerciseName)]
    if (names.some(holds)) return 0
    const [main, ...secondary] = (exercise.muscles ?? []).map(normalizeExerciseName)
    const primary = [...names, main ?? '', normalizeExerciseName(exercise.category ?? ''), normalizeExerciseName(exercise.equipment ?? '')]
    if (holds(primary.join(' | '))) return 1
    return holds([...primary, ...secondary].join(' | ')) ? 2 : null
  }
}

// A history repeats both saved names and catalogue entries. Reuse answers only within this search.
export function createExerciseMatcher(query: string) {
  const rank = exerciseRanker(query)
  const answers = new Map<string | Searchable, boolean>()
  return (exercise: Searchable) => {
    const key = hasSearchMetadata(exercise) ? exercise : exercise.name
    const cached = answers.get(key)
    if (cached !== undefined) return cached
    const matches = rank(exercise) !== null
    answers.set(key, matches)
    return matches
  }
}

// Matching exercises by rank, each rank in its own order.
export function rankByQuery<T extends Searchable>(list: T[], query: string): T[] {
  if (!query.trim()) return list.slice()
  const rank = exerciseRanker(query)
  const groups: [T[], T[], T[]] = [[], [], []]
  for (const exercise of list) {
    const index = rank(exercise)
    if (index !== null) groups[index].push(exercise)
  }
  return groups.flat()
}

export function searchExercises(query: string, category?: Category): Exercise[] {
  return rankByQuery(category ? exercises.filter((exercise) => exercise.category === category) : exercises, query)
}
