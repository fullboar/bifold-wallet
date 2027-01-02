import { BifoldAgent } from '../../../utils/agent'
import { findCredentialsForProof } from '../../../utils/helpers'
import { proofRecord, requestData, walletCredential } from '../__fixtures__/proofRequest'
import { createProofCredentialLookup } from '../createProofCredentialLookup'

jest.mock('../../../utils/helpers', () => ({ findCredentialsForProof: jest.fn() }))

const agent = {} as BifoldAgent
const t = ((key: string) => key) as never
const proof = proofRecord()
const wallet = [walletCredential('paint-new')]
const find = jest.mocked(findCredentialsForProof)

describe('createProofCredentialLookup', () => {
  beforeEach(() => jest.clearAllMocks())

  test.each([true, false])('looks up with what it was given, grouping %s', async (groupByReferent) => {
    const found = requestData()
    find.mockResolvedValue(found)

    await expect(createProofCredentialLookup({ agent, t, groupByReferent })(proof, wallet)).resolves.toBe(found)

    expect(find.mock.calls).toEqual([[agent, proof, wallet, t, groupByReferent]])
    expect(find.mock.calls[0][0]).toBe(agent)
    expect(find.mock.calls[0][2]).toBe(wallet)
  })

  test('resolves with nothing without an agent, and looks nothing up', async () => {
    const lookup = createProofCredentialLookup({ agent: undefined, t, groupByReferent: false })

    await expect(lookup(proof, wallet)).resolves.toBeUndefined()

    expect(find).not.toHaveBeenCalled()
  })

  test('rejects when the lookup does', async () => {
    const failure = new Error('the store is closed')
    find.mockRejectedValue(failure)

    await expect(createProofCredentialLookup({ agent, t, groupByReferent: false })(proof, wallet)).rejects.toBe(failure)
  })
})
