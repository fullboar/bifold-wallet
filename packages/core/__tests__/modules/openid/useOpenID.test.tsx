import { useAgent } from '@bifold/react-hooks'
import { renderHook } from '@testing-library/react-native'
import { DeviceEventEmitter } from 'react-native'

import { EventTypes } from '../../../src/constants'
import { useOpenID } from '../../../src/modules/openid/hooks/openid'
import { BifoldError } from '../../../src/types/error'
import { BasicAppContext } from '../../helpers/app'
import { addOpenIdApis } from '../../helpers/openid'
import { addIssuerAndVerifier, OFFER_URI, REQUEST_URI } from '../../helpers/openidFlow'
import { expectNowAndLater, settle } from '../../helpers/screen'
import { testW3cCredentialRecord } from '../../screens/fixtures/w3c-proof-request'

describe('useOpenID', () => {
  let apis: ReturnType<typeof addOpenIdApis>
  let remote: ReturnType<typeof addIssuerAndVerifier>
  let failures: BifoldError[]
  let stopListening: () => void

  const run = async (params: Parameters<typeof useOpenID>[0]) => {
    const { result } = renderHook(() => useOpenID(params), { wrapper: BasicAppContext })
    await settle()
    return result
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    apis = addOpenIdApis(useAgent(), [])
    remote = addIssuerAndVerifier(useAgent(), { issues: testW3cCredentialRecord })
    failures = []
    const listener = DeviceEventEmitter.addListener(EventTypes.OPENID_CONNECTION_ERROR, (error: BifoldError) =>
      failures.push(error)
    )
    stopListening = () => listener.remove()
  })

  afterEach(() => {
    stopListening()
    apis.remove()
    jest.useRealTimers()
  })

  // https://github.com/fullboar/bifold-wallet/issues/254
  test.each([
    {
      what: 'an offer that fails sends one error with code 1043, titled as an accept failure (#254),',
      params: { openIDUri: OFFER_URI },
      resolve: () => remote.resolveOffer,
      title: 'Error.Title1024',
    },
    {
      what: 'a proof request that fails sends one error with code 1043',
      params: { openIDPresentationUri: REQUEST_URI },
      resolve: () => remote.resolveRequest,
      title: 'Error.Title1043',
    },
  ])('$what and returns no record', async ({ params, resolve, title }) => {
    resolve().mockRejectedValueOnce(new Error('stub'))
    const result = await run(params)

    await expectNowAndLater(() => {
      expect(failures).toHaveLength(1)
      expect(result.current).toBeUndefined()
    })
    expect(failures[0]).toMatchObject({ code: 1043, title })
  })

  test('with neither address, it asks for nothing and returns nothing', async () => {
    const result = await run({})

    await expectNowAndLater(() => {
      expect(remote.resolveOffer).not.toHaveBeenCalled()
      expect(remote.resolveRequest).not.toHaveBeenCalled()
      expect(failures).toEqual([])
      expect(result.current).toBeUndefined()
    })
  })
})
