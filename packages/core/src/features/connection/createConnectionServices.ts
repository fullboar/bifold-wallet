import { BifoldAgent } from '../../utils/agent'

import { ConnectionServices } from './useConnectionViewModel'

/** Call inside `useMemo`: each call returns new functions, and a new one makes the feature ask the agent again. */
export const createConnectionServices = (agent: BifoldAgent): ConnectionServices => ({
  findOutOfBandRecord: (id) => agent.modules.didcomm.oob.findById(id),
  listConnections: () => agent.modules.didcomm.connections.getAll(),
})
