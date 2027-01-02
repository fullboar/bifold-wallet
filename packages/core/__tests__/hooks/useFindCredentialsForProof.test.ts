import { useAgent } from '@bifold/react-hooks'
import { renderHook } from '@testing-library/react-native'
import { useTranslation } from 'react-i18next'

import { useServices } from '../../src/container-api'
import { createProofCredentialLookup } from '../../src/features/proof-request/createProofCredentialLookup'
import { useFindCredentialsForProof } from '../../src/hooks/proofs'

jest.mock('../../src/container-api', () => ({
  ...jest.requireActual('../../src/container-api'),
  useServices: jest.fn(),
}))
jest.mock('react-i18next', () => ({
  useTranslation: jest.fn(),
  initReactI18next: { type: '3rdParty', init: jest.fn() },
}))
jest.mock('../../src/features/proof-request/createProofCredentialLookup', () => ({
  createProofCredentialLookup: jest.fn(() => jest.fn()),
}))

describe('useFindCredentialsForProof', () => {
  const first = { agent: { id: 'first' }, t: (key: string) => key, groupByReferent: false }
  const changes: [keyof typeof first, Partial<typeof first>][] = [
    ['agent', { agent: { id: 'second' } }],
    ['t', { t: (key: string) => `fr ${key}` }],
    ['groupByReferent', { groupByReferent: true }],
  ]
  let inputs: typeof first

  beforeEach(() => {
    jest.clearAllMocks()
    inputs = first
    jest.mocked(useAgent).mockImplementation(() => ({ agent: inputs.agent }) as never)
    jest.mocked(useTranslation).mockImplementation(() => ({ t: inputs.t }) as never)
    jest.mocked(useServices).mockImplementation(() => [inputs.groupByReferent] as never)
  })

  test.each(changes)('returns a new lookup only when an input changes: %s', (_, change) => {
    const hook = renderHook(() => useFindCredentialsForProof())
    const lookup = hook.result.current

    hook.rerender({})
    expect(hook.result.current).toBe(lookup)
    expect(jest.mocked(createProofCredentialLookup).mock.calls).toEqual([[first]])

    inputs = { ...first, ...change }
    hook.rerender({})

    expect(hook.result.current).not.toBe(lookup)
    expect(jest.mocked(createProofCredentialLookup).mock.calls).toEqual([[first], [inputs]])
  })
})
