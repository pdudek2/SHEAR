import { useLocalSearchParams } from 'expo-router'
import { ExerciseDetailScreen } from '../../../src/ExerciseLibraryScreen'
export default function ExerciseDetailRoute() {
  const { source, id, from } = useLocalSearchParams<{ source: string; id: string; from?: string }>()
  return <ExerciseDetailScreen source={source ?? ''} id={id ?? ''} from={from} />
}
