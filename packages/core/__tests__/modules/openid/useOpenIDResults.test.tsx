import { useAgent } from '@bifold/react-hooks'
import { renderHook } from '@testing-library/react-native'
import { DeviceEventEmitter } from 'react-native'

import { EventTypes } from '../../../src/constants'
import { useOpenID } from '../../../src/modules/openid/hooks/openid'
import { BasicAppContext } from '../../helpers/app'
import { addOpenIdApis } from '../../helpers/openid'
import { addIssuerAndVerifier, OFFER_URI, REQUEST_URI, resolvedRequest } from '../../helpers/openidFlow'
import { expectNowAndLater, settle } from '../../helpers/screen'
import { testW3cCredentialRecord } from '../../screens/fixtures/w3c-proof-request'

describe('useOpenID, what it returns', () => {
  let apis: ReturnType<typeof addOpenIdApis>
  const sent = jest.fn()
  let listener: ReturnType<typeof DeviceEventEmitter.addListener>

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    apis = addOpenIdApis(useAgent(), [])
    addIssuerAndVerifier(useAgent(), { issues: testW3cCredentialRecord })
    listener = DeviceEventEmitter.addListener(EventTypes.OPENID_CONNECTION_ERROR, sent)
  })

  afterEach(() => {
    listener.remove()
    apis.remove()
    jest.useRealTimers()
  })

  test.each([
    ['an offer link returns the offered credential', { openIDUri: OFFER_URI }, testW3cCredentialRecord],
    [
      'a request link returns the request',
      { openIDPresentationUri: REQUEST_URI },
      {
        ...resolvedRequest,
        type: 'OpenId4VPRequestRecord',
        verifierHostName: 'verifier.example',
        createdAt: expect.any(Date),
      },
    ],
  ])('%s and sends no event', async (_, params, record) => {
    const { result } = renderHook(() => useOpenID(params), { wrapper: BasicAppContext })
    await settle()

    await expectNowAndLater(() => {
      expect(result.current).toEqual(record)
      expect(sent).not.toHaveBeenCalled()
    })
  })
})
