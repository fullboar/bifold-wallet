import { useAgent } from '@bifold/react-hooks'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { createNavigationContainerRef, NavigationContainer, ParamListBase } from '@react-navigation/native'
import { CardStyleInterpolators, createStackNavigator } from '@react-navigation/stack'
import { act, fireEvent, render, RenderAPI, within } from '@testing-library/react-native'
import React from 'react'
import { View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import HeaderWithBanner from '../../src/components/views/HeaderWithBanner'
import { deferred } from '../../src/features/proof-request/__fixtures__/proofRequest'
import ScreenLayout from '../../src/layout/ScreenLayout'
import DeliveryStack from '../../src/navigators/DeliveryStack'
import { Screens, Stacks, TabStacks } from '../../src/types/navigators'
import { testIdWithKey } from '../../src/utils/testable'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import { collectErrors, settle, waitForLateCalls } from '../helpers/screen'
import { contractorCard, employeeCard } from '../screens/fixtures/openid-credentials'
import { employeeMatch, identityMatch, pexPayload, pexRequest } from '../screens/fixtures/openid-proof-requests'
import { testW3cCredentialRecord } from '../screens/fixtures/w3c-proof-request'

// The shared mocks have no navigators.
jest.unmock('@react-navigation/core')
jest.unmock('@react-navigation/native')

const HomeStandIn = () => <View testID="home" />

const Root = createStackNavigator()
const Tab = createBottomTabNavigator()
const Home = createStackNavigator()

const HomeStack = () => (
  <Home.Navigator>
    <Home.Screen name={Screens.Home} component={HomeStandIn} />
  </Home.Navigator>
)

const TabStack = () => (
  <Tab.Navigator>
    <Tab.Screen name={TabStacks.HomeStack} component={HomeStack} />
  </Tab.Navigator>
)

// The two routes of `MainStack` that matter here, with its options for the delivery stack.
const MainStack = () => (
  <Root.Navigator screenOptions={{ headerShown: false }}>
    <Root.Screen name={Stacks.TabStack} component={TabStack} />
    <Root.Screen
      name={Stacks.ConnectionStack}
      component={DeliveryStack}
      options={{
        gestureEnabled: false,
        cardStyleInterpolator: CardStyleInterpolators.forVerticalIOS,
        presentation: 'modal',
      }}
    />
  </Root.Navigator>
)

type ShareResult = { serverResponse: { status: number; body: object } }

// A screen with another on top of it is hidden from queries.
const hidden = { includeHiddenElements: true }

// The whole action, because another target can leave the same routes behind.
const goHome = { type: 'NAVIGATE', payload: { name: TabStacks.HomeStack, params: { screen: Screens.Home } } }

describe('an OpenID proof request in the delivery stack', () => {
  let navigation: ReturnType<typeof createNavigationContainerRef<ParamListBase>>
  let apis: ReturnType<typeof addOpenIdApis>
  let errors: ReturnType<typeof collectErrors>
  // An action no navigator takes changes neither the routes nor the actions recorded.
  const unhandled = jest.fn()

  const mount = async () => {
    const tree = render(
      <BasicAppContext>
        <NavigationContainer ref={navigation} onUnhandledAction={unhandled}>
          <MainStack />
        </NavigationContainer>
      </BasicAppContext>
    )
    await act(async () =>
      navigation.navigate(Stacks.ConnectionStack, {
        screen: Screens.OpenIDProofPresentation,
        params: { credential: pexRequest() },
      })
    )
    await settle(1_000)
    return tree
  }

  const press = async (tree: RenderAPI, key: string) => {
    fireEvent.press(tree.getByTestId(testIdWithKey(key)))
    await settle(1_000)
  }

  const codes = () => errors.errors.map(({ code }) => code)

  // Without the route that asked.
  const navigations = () => {
    const actions: object[] = []
    navigation.addListener(
      '__unsafe_action__' as never,
      (({ data }: { data: { action: { type: string; payload?: object } } }) => {
        const { type, payload } = data.action
        actions.push({ type, payload })
      }) as never
    )
    return actions
  }

  const header = (tree: RenderAPI) => within(tree.UNSAFE_getByType(HeaderWithBanner))

  const expectHome = (tree: RenderAPI) => {
    expect(navigation.getRootState().routes.map((route) => route.name)).toEqual([Stacks.TabStack])
    expect(navigation.getCurrentRoute()?.name).toBe(Screens.Home)
    expect(tree.queryByTestId('home')).not.toBeNull()
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    navigation = createNavigationContainerRef<ParamListBase>()
    apis = addOpenIdApis(useAgent(), [employeeCard, contractorCard, testW3cCredentialRecord])
    errors = collectErrors()
  })

  afterEach(() => {
    apis.remove()
    errors.stop()
    jest.useRealTimers()
  })

  test('its header has the Home button and no back button', async () => {
    const tree = await mount()

    const buttons = header(tree).getAllByRole('button')

    expect(buttons.map((button) => button.props.accessibilityLabel)).toEqual(['Global.Home'])
  })

  test('its header has no title, and the request’s own title shows once', async () => {
    const tree = await mount()

    expect(header(tree).getByRole('header').props.children).toBe('')
    expect(tree.queryAllByText('ProofRequest.OID4VCTitle', hidden)).toHaveLength(1)
  })

  test('its safe area leaves the top edge to the header', async () => {
    const tree = await mount()

    const safeArea = tree.UNSAFE_getByType(ScreenLayout).findByType(SafeAreaView)

    expect(safeArea.props.edges).toEqual(['left', 'right', 'bottom'])
  })

  test('Home leaves for Home and sends nothing', async () => {
    const tree = await mount()
    const actions = navigations()

    await press(tree, 'HomeButton')
    await waitForLateCalls()

    expectHome(tree)
    expect(actions).toEqual([goHome])
    expect(apis.acceptPresentation).not.toHaveBeenCalled()
    expect(codes()).toEqual([])
  })

  test.each([
    {
      outcome: 'resolves',
      finish: ({ resolve }: ReturnType<typeof deferred<ShareResult>>) =>
        resolve({ serverResponse: { status: 200, body: {} } }),
      raised: [],
    },
    {
      outcome: 'rejects',
      finish: ({ reject }: ReturnType<typeof deferred<ShareResult>>) => reject(new Error('share failed')),
      raised: [1027],
    },
  ])(
    'Home pressed while a share runs leaves for Home, and nothing navigates after the share $outcome',
    async ({ finish, raised }) => {
      const share = deferred<ShareResult>()
      apis.acceptPresentation.mockReturnValueOnce(share.promise)
      const tree = await mount()
      const actions = navigations()
      await press(tree, 'AcceptCredentialOffer')
      expect(apis.acceptPresentation).toHaveBeenCalledTimes(1)

      await press(tree, 'HomeButton')

      expectHome(tree)
      expect(actions).toEqual([goHome])

      await act(async () => finish(share))
      await waitForLateCalls()

      expectHome(tree)
      expect(actions).toEqual([goHome])
      expect(unhandled).not.toHaveBeenCalled()
      expect(apis.acceptPresentation.mock.calls).toStrictEqual([
        [pexPayload({ employment: employeeMatch(), identity: identityMatch() })],
      ])
      expect(codes()).toEqual(raised)
    }
  )
})
