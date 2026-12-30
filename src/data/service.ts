import { mockWorkspace, scenario } from './mock/workspace'
import { httpWorkspace } from './http/workspace'
export const workspaceService = import.meta.env.VITE_USE_MOCKS === 'false' ? httpWorkspace : mockWorkspace
export const needsConnectionCheck = workspaceService.mode === 'http' || ['slow', 'error', 'empty'].includes(scenario ?? '')
