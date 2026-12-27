import type { Bundle } from '../domain/types'

export type Notify = (message: string, tone?: 'success' | 'error' | 'info') => void

export interface PageProps {
  bundle: Bundle
  onBundle: (bundle: Bundle) => void
  notify: Notify
}

export const DIFF_OPTIONS = [
  { value: '', label: '全部难度' },
  { value: '0', label: 'BASIC' },
  { value: '1', label: 'ADVANCED' },
  { value: '2', label: 'EXPERT' },
  { value: '3', label: 'MASTER' },
  { value: '4', label: 'Re:MASTER' }
]
