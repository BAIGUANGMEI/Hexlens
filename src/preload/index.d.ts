import type { HexLensApi } from './index'

declare global {
  interface Window {
    hexlens: HexLensApi
  }
}
