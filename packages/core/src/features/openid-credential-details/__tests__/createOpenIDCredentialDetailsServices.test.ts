import { Agent } from '@credo-ts/core'

import { OpenIDCredentialType } from '../../../modules/openid/types'
import { createOpenIDCredentialDetailsServices } from '../createOpenIDCredentialDetailsServices'

const stores = {
  w3cCredentials: { getById: jest.fn() },
  sdJwtVc: { getById: jest.fn() },
  mdoc: { getById: jest.fn() },
}

describe('createOpenIDCredentialDetailsServices', () => {
  test('reads the W3C store for a type that is neither SD-JWT nor mdoc', async () => {
    const record = { id: 'a-credential' }
    stores.w3cCredentials.getById.mockResolvedValue(record)
    const { getCredential } = createOpenIDCredentialDetailsServices(stores as unknown as Agent)

    await expect(getCredential('a-credential', undefined as unknown as OpenIDCredentialType)).resolves.toBe(record)

    expect(stores.w3cCredentials.getById.mock.calls).toEqual([['a-credential']])
    expect(stores.sdJwtVc.getById).not.toHaveBeenCalled()
    expect(stores.mdoc.getById).not.toHaveBeenCalled()
  })
})
