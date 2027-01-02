import { useAgent } from '@bifold/react-hooks'
import { act, render } from '@testing-library/react-native'
import React from 'react'
import { DeviceEventEmitter } from 'react-native'

import { EventTypes } from '../../src/constants'
import { StoreContext } from '../../src/contexts/store'
import OpenIDConnection from '../../src/modules/openid/screens/OpenIDConnection'
import { Screens } from '../../src/types/navigators'
import { BifoldError } from '../../src/types/error'
import { testDefaultState } from '../contexts/store'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import { addIssuerAndVerifier, OFFER_URI, REQUEST_URI, screenNavigation } from '../helpers/openidFlow'
import { expectNowAndLater, settle, shown } from '../helpers/screen'
import { testW3cCredentialRecord } from './fixtures/w3c-proof-request'

type Params = { openIDUri?: string; openIDPresentationUri?: string }

const genericErrorsOff = [
  { ...testDefaultState, preferences: { ...testDefaultState.preferences, genericErrorMessages: false } },
  jest.fn(),
] as never
const WithGenericErrorsOff = ({ children }: React.PropsWithChildren) => (
  <StoreContext.Provider value={genericErrorsOff}>{children}</StoreContext.Provider>
)

describe('OpenID loading screen, its links', () => {
  let apis: ReturnType<typeof addOpenIdApis>
  let remote: ReturnType<typeof addIssuerAndVerifier>
  let nav: ReturnType<typeof screenNavigation>

  const open = async (params: Params, Frame: React.ComponentType<React.PropsWithChildren> = React.Fragment) => {
    const tree = render(
      <Frame>
        <BasicAppContext>
          <OpenIDConnection navigation={nav.navigation as never} route={{ params } as never} />
        </BasicAppContext>
      </Frame>
    )
    await settle()
    return tree
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    apis = addOpenIdApis(useAgent(), [])
    remote = addIssuerAndVerifier(useAgent(), { issues: testW3cCredentialRecord })
    nav = screenNavigation()
  })

  afterEach(() => {
    apis.remove()
    jest.useRealTimers()
  })

  test('with both links, only the offer is opened', async () => {
    await open({ openIDUri: OFFER_URI, openIDPresentationUri: REQUEST_URI })

    await expectNowAndLater(() => {
      expect(nav.navigation.replace.mock.calls).toEqual([
        [Screens.OpenIDCredentialOffer, { credential: testW3cCredentialRecord }],
      ])
      expect(remote.resolveRequest).not.toHaveBeenCalled()
    })
  })

  test('with neither link, it opens nothing and keeps loading', async () => {
    const tree = await open({})

    await expectNowAndLater(() => {
      expect(shown(tree, 'Loading')).toBe(true)
      expect(remote.resolveOffer).not.toHaveBeenCalled()
      expect(remote.resolveRequest).not.toHaveBeenCalled()
      expect(nav.navigation.replace).not.toHaveBeenCalled()
      expect(tree.queryByText('FullScreenErrorModal.PrimaryCTA')).toBeNull()
    })
  })

  test('in strict mode, one mounting still loads one link, once', async () => {
    await open({ openIDUri: OFFER_URI }, React.StrictMode)

    await expectNowAndLater(() => {
      expect(remote.resolveOffer.mock.calls).toEqual([[OFFER_URI]])
      expect(nav.navigation.replace).toHaveBeenCalledTimes(1)
    })
  })

  test('an OPENID_CONNECTION_ERROR sent from elsewhere shows no error here', async () => {
    remote.resolveOffer.mockReturnValueOnce(new Promise(() => {}))
    const tree = await open({ openIDUri: OFFER_URI })

    act(() => {
      DeviceEventEmitter.emit(
        EventTypes.OPENID_CONNECTION_ERROR,
        new BifoldError('title', 'description', 'message', 1043)
      )
    })

    await expectNowAndLater(() => {
      expect(tree.queryByText('FullScreenErrorModal.PrimaryCTA')).toBeNull()
      expect(shown(tree, 'Loading')).toBe(true)
    })
  })

  test.each([
    ['an offer', { openIDUri: OFFER_URI }, () => remote.resolveOffer],
    ['a request', { openIDPresentationUri: REQUEST_URI }, () => remote.resolveRequest],
  ])('%s that fails to load shows one error and sends no event', async (_, params, resolve) => {
    resolve().mockRejectedValueOnce(new Error('stub'))
    const sent = jest.fn()
    const listeners = [EventTypes.ERROR_ADDED, EventTypes.OPENID_CONNECTION_ERROR].map((type) =>
      DeviceEventEmitter.addListener(type, sent)
    )
    const tree = await open(params)

    await expectNowAndLater(() => {
      expect(tree.getAllByText('FullScreenErrorModal.PrimaryCTA')).toHaveLength(1)
      expect(sent).not.toHaveBeenCalled()
    })
    listeners.forEach((listener) => listener.remove())
  })

  test.each([
    ['an offer', { openIDUri: OFFER_URI }, () => remote.resolveOffer, 'Error.Message1024'],
    ['a request', { openIDPresentationUri: REQUEST_URI }, () => remote.resolveRequest, 'Error.Message1043'],
  ])(
    'with generic error messages off, %s that fails to load shows the translated text, not the technical one',
    async (_, params, resolve, translated) => {
      resolve().mockRejectedValueOnce(new Error('marker text'))
      const tree = await open(params, WithGenericErrorsOff)

      await expectNowAndLater(() => {
        expect(tree.queryByText(translated)).not.toBeNull()
        expect(tree.queryByText(/marker text/)).toBeNull()
      })
    }
  )
})
