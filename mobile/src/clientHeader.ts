import { CLIENT_HEADER } from '../../src/shared/clientHeader'

export const clientHeaders = { [CLIENT_HEADER]: `android ${process.env.EXPO_PUBLIC_COMMIT ?? 'dev'}` }
