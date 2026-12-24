import { CLIENT_HEADER } from '../shared/clientHeader'

declare const __APP_BUILD__: string

export const clientHeaders = { [CLIENT_HEADER]: `web ${typeof __APP_BUILD__ === 'string' ? __APP_BUILD__ : 'dev'}` }
