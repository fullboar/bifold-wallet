import { useAgent } from '@bifold/react-hooks'
import { fireEvent, render } from '@testing-library/react-native'
import React from 'react'
import { BackHandler } from 'react-native'

import { StoreContext } from '../../src/contexts/store'
import OpenIDConnection from '../../src/modules/openid/screens/OpenIDConnection'
import { Screens, TabStacks } from '../../src/types/navigators'
import { testDefaultState } from '../contexts/store'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import {
  addIssuerAndVerifier,
  OFFER_URI,
  REQUEST_URI,
  resolvedOffer,
  resolvedRequest,
  screenNavigation,
  takeAgentAway,
} from '../helpers/openidFlow'
import { collectErrors, expectNowAndLater, press, settle, shown } from '../helpers/screen'
import { testW3cCredentialRecord } from './fixtures/w3c-proof-request'

// The default store replaces every error title with a generic one.
const showsErrorTitles = [
  { ...testDefaultState, preferences: { ...testDefaultState.preferences, genericErrorMessages: false } },
  jest.fn(),
] as never

type Params = { openIDUri?: string; openIDPresentationUri?: string }

describe('OpenID loading screen', () => {
  let apis: ReturnType<typeof addOpenIdApis>
  let remote: ReturnType<typeof addIssuerAndVerifier>
  let nav: ReturnType<typeof screenNavigation>
  let raised: ReturnType<typeof collectErrors>
  let giveAgentBack = () => {}
  const addBackHandler = jest.spyOn(BackHandler, 'addEventListener')

  const screen = (params: Params) => (
    <BasicAppContext>
      <StoreContext.Provider value={showsErrorTitles}>
        <OpenIDConnection navigation={nav.navigation as never} route={{ params } as never} />
      </StoreContext.Provider>
    </BasicAppContext>
  )

  const open = async (params: Params) => {
    const tree = render(screen(params))
    await settle()
    return tree
  }

  const errorShown = (tree: ReturnType<typeof render>) => tree.queryByText('FullScreenErrorModal.PrimaryCTA') !== null

  const expectStillLoading = (tree: ReturnType<typeof render>) => {
    expect(shown(tree, 'Loading')).toBe(true)
    expect(errorShown(tree)).toBe(false)
    expect(nav.navigation.replace).not.toHaveBeenCalled()
    expect(nav.navigation.navigate).not.toHaveBeenCalled()
    expect(nav.parentNavigate).not.toHaveBeenCalled()
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    apis = addOpenIdApis(useAgent(), [])
    remote = addIssuerAndVerifier(useAgent(), { issues: testW3cCredentialRecord })
    nav = screenNavigation()
    raised = collectErrors()
  })

  afterEach(() => {
    giveAgentBack()
    raised.stop()
    apis.remove()
    jest.useRealTimers()
  })

  afterAll(() => addBackHandler.mockRestore())

  test('an offer is replaced by the offer screen, once', async () => {
    const tree = await open({ openIDUri: OFFER_URI })

    await expectNowAndLater(() => {
      expect(nav.navigation.replace.mock.calls).toEqual([
        [Screens.OpenIDCredentialOffer, { credential: testW3cCredentialRecord }],
      ])
    })
    expect(remote.resolveOffer.mock.calls).toEqual([[OFFER_URI]])
    expect(remote.resolveRequest).not.toHaveBeenCalled()
    expect(apis.store).not.toHaveBeenCalled()
    expect(apis.acceptPresentation).not.toHaveBeenCalled()
    expect(errorShown(tree)).toBe(false)
    expect(nav.navigation.navigate).not.toHaveBeenCalled()
    expect(nav.parentNavigate).not.toHaveBeenCalled()
  })

  test('a proof request is replaced by the proof request screen, once', async () => {
    const tree = await open({ openIDPresentationUri: REQUEST_URI })

    await expectNowAndLater(() => {
      expect(nav.navigation.replace.mock.calls).toEqual([
        [
          Screens.OpenIDProofPresentation,
          {
            credential: {
              ...resolvedRequest,
              type: 'OpenId4VPRequestRecord',
              verifierHostName: 'verifier.example',
              createdAt: expect.any(Date),
            },
          },
        ],
      ])
    })
    expect(remote.resolveRequest.mock.calls).toEqual([[REQUEST_URI]])
    expect(remote.resolveOffer).not.toHaveBeenCalled()
    expect(apis.store).not.toHaveBeenCalled()
    expect(apis.acceptPresentation).not.toHaveBeenCalled()
    expect(errorShown(tree)).toBe(false)
    expect(nav.parentNavigate).not.toHaveBeenCalled()
  })

  // https://github.com/fullboar/bifold-wallet/issues/254
  test.each([
    {
      what: 'an offer that fails shows its error, titled as an accept failure (#254),',
      params: { openIDUri: OFFER_URI },
      resolve: () => remote.resolveOffer,
      title: 'Error.Title1024',
    },
    {
      what: 'a proof request that fails shows its error',
      params: { openIDPresentationUri: REQUEST_URI },
      resolve: () => remote.resolveRequest,
      title: 'Error.Title1043',
    },
  ])('$what and stays on the loading screen', async ({ params, resolve, title }) => {
    resolve().mockRejectedValueOnce(new Error('stub'))
    const tree = await open(params)

    await expectNowAndLater(() => {
      expect(tree.queryByText(title)).not.toBeNull()
      expect(raised.errors).toEqual([])
      expect(nav.navigation.replace).not.toHaveBeenCalled()
      expect(nav.navigation.navigate).not.toHaveBeenCalled()
      expect(nav.parentNavigate).not.toHaveBeenCalled()
    })
    expect(resolve()).toHaveBeenCalledTimes(1)
  })

  test.each([
    {
      control: 'its button',
      leave: (tree: ReturnType<typeof render>) => fireEvent.press(tree.getByText('FullScreenErrorModal.PrimaryCTA')),
    },
    { control: 'its back arrow', leave: (tree: ReturnType<typeof render>) => press(tree, 'BackButton') },
  ])('the error goes home by $control, through the parent', async ({ leave }) => {
    remote.resolveOffer.mockRejectedValueOnce(new Error('stub'))
    const tree = await open({ openIDUri: OFFER_URI })

    await leave(tree)

    await expectNowAndLater(() => {
      expect(nav.parentNavigate.mock.calls).toEqual([[TabStacks.HomeStack, { screen: Screens.Home }]])
      expect(nav.navigation.navigate).not.toHaveBeenCalled()
      expect(nav.navigation.replace).not.toHaveBeenCalled()
    })
  })

  test('waits for the agent, showing nothing but the spinner, then carries on', async () => {
    giveAgentBack = takeAgentAway()
    const tree = await open({ openIDUri: OFFER_URI })

    await expectNowAndLater(() => expectStillLoading(tree))
    expect(remote.resolveOffer).not.toHaveBeenCalled()

    giveAgentBack()
    tree.rerender(screen({ openIDUri: OFFER_URI }))
    await settle()

    await expectNowAndLater(() => {
      expect(nav.navigation.replace.mock.calls).toEqual([
        [Screens.OpenIDCredentialOffer, { credential: testW3cCredentialRecord }],
      ])
      expect(remote.resolveOffer.mock.calls).toEqual([[OFFER_URI]])
    })
  })

  test('blocks the Android back button until unmounted', async () => {
    const remove = jest.fn()
    addBackHandler.mockReturnValueOnce({ remove })
    const tree = await open({ openIDUri: OFFER_URI })

    expect(addBackHandler.mock.calls).toEqual([['hardwareBackPress', expect.any(Function)]])
    expect(addBackHandler.mock.calls[0][1]({} as never)).toBe(true)
    expect(remove).not.toHaveBeenCalled()

    tree.unmount()

    expect(remove).toHaveBeenCalledTimes(1)
  })

  test('a result that arrives after the screen has gone opens nothing', async () => {
    let arrive = () => {}
    remote.resolveOffer.mockReturnValueOnce(
      new Promise((resolve) => {
        arrive = () => resolve(resolvedOffer())
      })
    )
    const tree = await open({ openIDUri: OFFER_URI })
    expectStillLoading(tree)

    tree.unmount()
    arrive()

    await expectNowAndLater(() => {
      expect(nav.navigation.replace).not.toHaveBeenCalled()
      expect(nav.navigation.navigate).not.toHaveBeenCalled()
      expect(nav.parentNavigate).not.toHaveBeenCalled()
    })
  })
})
