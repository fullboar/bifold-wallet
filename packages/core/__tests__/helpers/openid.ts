import { useAgent } from '@bifold/react-hooks'
import { MdocRecord, SdJwtVcRecord, W3cCredentialRecord, W3cV2CredentialRecord } from '@credo-ts/core'

import { OpenIDCredentialRecord } from '../../src/modules/openid/credentialRecord'

const fakeDelete = () => jest.fn<Promise<void>, [id: string]>(async () => undefined)

const recordStore = (records: OpenIDCredentialRecord[], deleteById: ReturnType<typeof fakeDelete>) => ({
  getAll: jest.fn(async () => [...records]),
  getById: jest.fn(async (id: string) => {
    const record = records.find((candidate) => candidate.id === id)
    if (!record) throw new Error(`no record ${id}`)
    return record
  }),
  deleteById,
})

// The shared agent mock has no OpenID APIs. These are added for one test, then removed.
export const addOpenIdApis = (mocked: ReturnType<typeof useAgent>, stored: OpenIDCredentialRecord[]) => {
  const agent = mocked.agent as unknown as Record<string, unknown> & { modules: Record<string, unknown> }
  const deleteById = { w3c: fakeDelete(), w3cV2: fakeDelete(), sdJwt: fakeDelete(), mdoc: fakeDelete() }
  const ofType = (type: new (...args: never[]) => OpenIDCredentialRecord) =>
    stored.filter((record) => record instanceof type)
  const w3c = recordStore(ofType(W3cCredentialRecord), deleteById.w3c)
  const w3cV2 = recordStore(ofType(W3cV2CredentialRecord), deleteById.w3cV2)
  const sdJwt = recordStore(ofType(SdJwtVcRecord), deleteById.sdJwt)
  const mdoc = recordStore(ofType(MdocRecord), deleteById.mdoc)
  const store = jest.fn(async () => undefined)
  const acceptPresentation = jest.fn(async () => ({ serverResponse: { status: 200, body: {} } }))
  const sendNotification = jest.fn(async () => undefined)

  agent.w3cCredentials = { ...w3c, store }
  agent.w3cV2Credentials = w3cV2
  agent.sdJwtVc = sdJwt
  agent.mdoc = mdoc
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

  return {
    store,
    getById: w3c.getById,
    lookups: { w3c: w3c.getById, w3cV2: w3cV2.getById, sdJwt: sdJwt.getById, mdoc: mdoc.getById },
    deleteById,
    acceptPresentation,
    sendNotification,
    remove,
  }
}
