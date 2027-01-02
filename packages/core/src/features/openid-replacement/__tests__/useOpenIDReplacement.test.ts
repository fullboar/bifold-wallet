import { renderHook } from '@testing-library/react-native'

import { OpenIDCredentialRecord } from '../../../modules/openid/credentialRecord'
import { useOpenIDReplacement } from '../useOpenIDReplacement'

const credential = { id: 'replacement' } as OpenIDCredentialRecord

const setUp = () => {
  const args = {
    services: { findReplacement: jest.fn<OpenIDCredentialRecord | undefined, [string]>() },
    onOfferReady: jest.fn(),
    onNotReady: jest.fn(),
  }
  const { result, rerender } = renderHook(() => useOpenIDReplacement(args))

  return { ...args, result, rerender }
}

describe('useOpenIDReplacement', () => {
  test('reports the replacement it finds under the id as ready', () => {
    const { result, services, onOfferReady, onNotReady } = setUp()
    services.findReplacement.mockReturnValue(credential)

    result.current('replacement')

    expect(services.findReplacement.mock.calls).toEqual([['replacement']])
    expect(onOfferReady.mock.calls).toEqual([[{ credential }]])
    expect(onOfferReady.mock.calls[0][0].credential).toBe(credential)
    expect(onNotReady).not.toHaveBeenCalled()
  })

  test('reports not ready when it finds none', () => {
    const { result, onOfferReady, onNotReady } = setUp()

    result.current('replacement')

    expect(onNotReady.mock.calls).toEqual([[]])
    expect(onOfferReady).not.toHaveBeenCalled()
  })

  test('looks again on each call', () => {
    const { result, services, onOfferReady, onNotReady } = setUp()

    result.current('replacement')
    services.findReplacement.mockReturnValue(credential)
    result.current('replacement')

    expect(onNotReady).toHaveBeenCalledTimes(1)
    expect(onOfferReady.mock.calls).toEqual([[{ credential }]])
    expect(onNotReady.mock.invocationCallOrder[0]).toBeLessThan(onOfferReady.mock.invocationCallOrder[0])
  })

  test('returns the same function while its arguments are the same', () => {
    const { result, rerender } = setUp()
    const first = result.current

    rerender({})

    expect(result.current).toBe(first)
  })

  test.each([
    { thrower: 'findReplacement', found: undefined },
    { thrower: 'onOfferReady', found: credential },
    { thrower: 'onNotReady', found: undefined },
  ] as const)('passes on an error from $thrower and reports nothing after it', ({ thrower, found }) => {
    const { result, services, onOfferReady, onNotReady } = setUp()
    const doubles = { findReplacement: services.findReplacement, onOfferReady, onNotReady }
    const stub = new Error('stub')
    services.findReplacement.mockReturnValue(found)
    doubles[thrower].mockImplementation(() => {
      throw stub
    })

    expect(() => result.current('replacement')).toThrow(stub)

    const reports = onOfferReady.mock.calls.length + onNotReady.mock.calls.length
    expect(reports).toBe(thrower === 'findReplacement' ? 0 : 1)
  })
})
