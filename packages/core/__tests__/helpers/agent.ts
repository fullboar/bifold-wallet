// Core's agent setup has no `modules.credentials`; some apps register one alongside `modules.didcomm`.
export const agentShapes = ['didcomm only', 'didcomm and a top-level credentials module'] as const

export type AgentShape = (typeof agentShapes)[number]

const credentialsDouble = () => ({
  acceptOffer: jest.fn(),
  declineOffer: jest.fn(),
  deleteById: jest.fn(),
  getById: jest.fn(),
  sendProblemReport: jest.fn(),
  update: jest.fn(),
})

export const agentWithCredentials = (shape: AgentShape) => {
  const didcomm = credentialsDouble()
  const topLevel = credentialsDouble()
  const modules = {
    didcomm: { credentials: didcomm },
    ...(shape === 'didcomm and a top-level credentials module' && { credentials: topLevel }),
  }

  return { agent: { modules }, didcomm, topLevel }
}

export const expectNeverCalled = (api: ReturnType<typeof credentialsDouble>) => {
  Object.values(api).forEach((operation) => expect(operation).not.toHaveBeenCalled())
}
