import { createContext, useContext, useEffect, useState } from 'react'
import { mockWorkspace } from './mock/workspace'
import type { WorkspaceKey, WorkspaceState } from './workspace-state'

export const WorkspaceScope = createContext('demo')
export function useSession<K extends WorkspaceKey>(key: K, initial: WorkspaceState[K] | (() => WorkspaceState[K]), normalize?: (stored: WorkspaceState[K]) => WorkspaceState[K]) {
  const scope = useContext(WorkspaceScope)
  const [value, setValue] = useState(() => {
    const stored = mockWorkspace.read(scope, key)
    if (stored !== undefined) return normalize ? normalize(stored) : stored
    return typeof initial === 'function' ? initial() : initial
  })
  useEffect(() => {
    try { mockWorkspace.write(scope, key, value) } catch { /* Storage can be unavailable in private browsing or at quota. */ }
  }, [scope, key, value])
  return [value, setValue] as const
}
