import { useAgent } from '@bifold/react-hooks'

import { OpenIDCredentialRecord } from '../../src/modules/openid/credentialRecord'

const findsNothing = () => ({
  getAll: jest.fn(async () => []),
  getById: jest.fn(async (id: string) => Promise.reject(new Error(`no record ${id}`))),
})

// The shared agent mock has no OpenID APIs. These are added for one test, then removed.
export const addOpenIdApis = (mocked: ReturnType<typeof useAgent>, stored: OpenIDCredentialRecord[]) => {
  const agent = mocked.agent as unknown as Record<string, unknown> & { modules: Record<string, unknown> }
  const store = jest.fn(async () => undefined)
  const getById = jest.fn(async (id: string) => {
    const record = stored.find((candidate) => candidate.id === id)
    if (!record) throw new Error(`no record ${id}`)
    return record
  })
  const acceptPresentation = jest.fn(async () => ({ serverResponse: { status: 200, body: {} } }))
  const sendNotification = jest.fn(async () => undefined)

  agent.w3cCredentials = { getAll: jest.fn(async () => [...stored]), getById, store }
  agent.w3cV2Credentials = findsNothing()
  agent.sdJwtVc = findsNothing()
  agent.mdoc = findsNothing()
  agent.openid4vc = { holder: { acceptOpenId4VpAuthorizationRequest: acceptPresentation } }
  agent.modules.openid4vc = { holder: { sendNotification } }

  const remove = () => {
    delete agent.w3cCredentials
    delete agent.w3cV2Credentials
    delete agent.sdJwtVc
    delete agent.mdoc
    delete agent.openid4vc
    delete agent.modules.openid4vc
  }

  return { store, getById, acceptPresentation, sendNotification, remove }
}
