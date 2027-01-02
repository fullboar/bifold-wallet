import { Agent, ClaimFormat, SdJwtVcRecord } from '@credo-ts/core'

import { credentialRegistry } from '../../../modules/openid/refresh/registry'
import { OpenIDCredentialType } from '../../../modules/openid/types'
import { createOpenIDCredentialDetailsServices } from '../createOpenIDCredentialDetailsServices'

const stores = {
  w3cCredentials: { getById: jest.fn() },
  sdJwtVc: { getById: jest.fn(), deleteById: jest.fn() },
  mdoc: { getById: jest.fn() },
}

describe('createOpenIDCredentialDetailsServices', () => {
  const record = new SdJwtVcRecord({
    id: 'employee-card',
    credentialInstances: [{ compactSdJwtVc: 'header.payload.signature~' }],
  })
  const { removeCredential } = createOpenIDCredentialDetailsServices(stores as unknown as Agent)

  const isListed = () => {
    const { expired, checked, replacements } = credentialRegistry.getState()
    return [expired.includes(record.id), checked.includes(record.id), Boolean(replacements[record.id])]
  }

  beforeEach(() => {
    jest.clearAllMocks()
    credentialRegistry.getState().reset()
    credentialRegistry.getState().markInvalid(record.id)
    credentialRegistry
      .getState()
      .markExpiredWithReplacement(record.id, { id: 'a-replacement', format: ClaimFormat.SdJwtDc })
  })

  test('keeps the registry entry when the delete rejects', async () => {
    const failure = new Error('delete failed')
    stores.sdJwtVc.deleteById.mockRejectedValue(failure)
    const { expired, checked, replacements } = credentialRegistry.getState()

    await expect(removeCredential(record)).rejects.toBe(failure)

    expect(credentialRegistry.getState()).toMatchObject({ expired, checked, replacements })
    expect(isListed()).toEqual([true, true, true])
  })

  test('clears the registry entry once the delete has resolved, and not before', async () => {
    let finishDelete!: () => void
    stores.sdJwtVc.deleteById.mockReturnValue(new Promise<void>((resolve) => (finishDelete = resolve)))

    const removal = removeCredential(record)

    expect(stores.sdJwtVc.deleteById.mock.calls).toEqual([[record.id]])
    expect(isListed()).toEqual([true, true, true])

    finishDelete()
    await removal

    expect(isListed().slice(0, 2)).toEqual([false, false])
  })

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
