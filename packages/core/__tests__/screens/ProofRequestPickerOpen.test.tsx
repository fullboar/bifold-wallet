import { useAgent, useConnectionById, useCredentials, useProofById } from '@bifold/react-hooks'
import { DidCommProofExchangeRecord, DidCommProofState } from '@credo-ts/didcomm'
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs'
import { createNavigationContainerRef, NavigationContainer, ParamListBase } from '@react-navigation/native'
import { CardStyleInterpolators, createStackNavigator, StackScreenProps } from '@react-navigation/stack'
import { act, fireEvent, render, RenderAPI, within } from '@testing-library/react-native'
import React, { useSyncExternalStore } from 'react'
import { View } from 'react-native'

import { animatedComponents } from '../../src/animated-components'
import { MainContainer } from '../../src/container-impl'
import { AnimatedComponentsProvider } from '../../src/contexts/animated-components'
import { StoreContext, useStore } from '../../src/contexts/store'
import { connectionRecord, proofRecord } from '../../src/features/proof-request/__fixtures__/proofRequest'
import ProofChangeCredential from '../../src/screens/ProofChangeCredential'
import ProofRequest from '../../src/screens/ProofRequest'
import { Screens, Stacks, TabStacks } from '../../src/types/navigators'
import { testIdWithKey } from '../../src/utils/testable'
import networkContext from '../contexts/network'
import { testDefaultState } from '../contexts/store'
import { CustomBasicAppContext } from '../helpers/app'
import { collectErrors, settle, waitForLateCalls } from '../helpers/screen'
import { wiringContainer } from '../helpers/wiring'

import { credentialsAnswer, paintFormatData, paintMatches, paintWallet } from './fixtures/paint-request'

// The shared mocks have no navigators, and answer `useIsFocused` with `true`.
jest.unmock('@react-navigation/core')
jest.unmock('@react-navigation/native')

type SetCredential = (credentialId: string) => void

// Records as the real providers hold them: a change draws every screen that reads it again.
const liveRecord = () => {
  let record = proofRecord()
  const listeners = new Set<() => void>()
  const subscribe = (listener: () => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }

  return {
    set: (next: DidCommProofExchangeRecord) => {
      record = next
      listeners.forEach((listener) => listener())
    },
    useRecord: () => useSyncExternalStore(subscribe, () => record),
  }
}

// The `onCredChange` that the picker route was last given.
let given: SetCredential

const HomeStandIn = () => <View testID="home" />

const ProofRoute = ({ navigation }: StackScreenProps<ParamListBase>) => (
  <View testID="proof-route">
    <ProofRequest navigation={navigation} proofId="proof-id" />
  </View>
)

const PickerRoute = (props: StackScreenProps<ParamListBase>) => {
  given = (props.route.params as { onCredChange: SetCredential }).onCredChange
  return (
    <View testID="picker-route">
      <ProofChangeCredential {...(props as any)} />
    </View>
  )
}

const Root = createStackNavigator()
const Tab = createBottomTabNavigator()
const Home = createStackNavigator()
const Delivery = createStackNavigator()
const Picker = createStackNavigator()

const HomeStack = () => (
  <Home.Navigator>
    <Home.Screen name={Screens.Home} component={HomeStandIn} />
  </Home.Navigator>
)

const TabStack = () => (
  <Tab.Navigator screenOptions={{ unmountOnBlur: true }}>
    <Tab.Screen name={TabStacks.HomeStack} component={HomeStack} />
  </Tab.Navigator>
)

const ConnectionStack = () => (
  <Delivery.Navigator
    screenOptions={{ presentation: 'modal', cardStyleInterpolator: CardStyleInterpolators.forVerticalIOS }}
  >
    <Delivery.Screen name={Screens.Connection} component={ProofRoute} />
  </Delivery.Navigator>
)

const ProofRequestsStack = () => (
  <Picker.Navigator>
    <Picker.Screen name={Screens.ProofChangeCredential} component={PickerRoute} />
  </Picker.Navigator>
)

// Draws the navigators on the condition `RootStack` uses.
const MainStack = () => {
  const [store] = useStore()

  return store.authentication.didAuthenticate ? (
    <Root.Navigator screenOptions={{ headerShown: false }}>
      <Root.Screen name={Stacks.TabStack} component={TabStack} />
      <Root.Screen
        name={Stacks.ConnectionStack}
        component={ConnectionStack}
        options={{
          gestureEnabled: false,
          cardStyleInterpolator: CardStyleInterpolators.forVerticalIOS,
          presentation: 'modal',
        }}
      />
      <Root.Screen name={Stacks.ProofRequestsStack} component={ProofRequestsStack} />
    </Root.Navigator>
  ) : null
}

const oldPaint = testIdWithKey('select:paint-old')
// A screen with another on top of it is hidden from queries.
const hidden = { includeHiddenElements: true }

describe('the proof request with the credential picker open', () => {
  const { agent } = useAgent()
  const { proofs, connections, oob } = agent!.modules.didcomm
  const dispatch = jest.fn()

  let navigation: ReturnType<typeof createNavigationContainerRef<ParamListBase>>
  let errors: ReturnType<typeof collectErrors>
  let context: MainContainer
  let records: ReturnType<typeof liveRecord>
  let didAuthenticate: boolean

  const element = () => (
    <CustomBasicAppContext container={context}>
      <StoreContext.Provider
        value={[
          { ...testDefaultState, authentication: { ...testDefaultState.authentication, didAuthenticate } },
          dispatch,
        ]}
      >
        <AnimatedComponentsProvider value={animatedComponents}>
          <NavigationContainer ref={navigation}>
            <MainStack />
          </NavigationContainer>
        </AnimatedComponentsProvider>
      </StoreContext.Provider>
    </CustomBasicAppContext>
  )

  // Long enough for a card to finish moving.
  const moved = () => settle(1_000)

  const openRequest = async () => {
    await act(async () => navigation.navigate(Stacks.ConnectionStack, { screen: Screens.Connection }))
    await moved()
  }

  const mount = async () => {
    const tree = render(element())
    await openRequest()
    return tree
  }

  const setUnlocked = async (tree: RenderAPI, value: boolean) => {
    didAuthenticate = value
    tree.rerender(element())
    await moved()
  }

  const openPicker = async (tree: RenderAPI) => {
    fireEvent.press(tree.getByTestId(testIdWithKey('ChangeCredential')))
    await moved()
  }

  const tapOldPaint = async (tree: RenderAPI) => {
    fireEvent.press(tree.getByTestId(oldPaint))
    await moved()
  }

  const share = async (tree: RenderAPI) => {
    fireEvent.press(tree.getByTestId(testIdWithKey('Share')))
    await moved()
  }

  // Every line of text on the proof request, in order.
  const shown = (tree: RenderAPI) =>
    within(tree.getByTestId('proof-route', hidden))
      .getAllByText(/./, hidden)
      .map((node) =>
        [node.props.children]
          .flat()
          .filter((child) => typeof child !== 'object')
          .join('')
      )

  // What a screen reader is told about each card of the picker, in order.
  const selectedStates = (tree: RenderAPI) =>
    tree.getAllByTestId(/\/select:/).map((card) => within(card).getByRole('button').props.accessibilityState.selected)

  const where = () => navigation.getRootState().routes.map((route) => route.name)

  // The navigation actions from here on, without the route that asked.
  const dispatched = () => {
    const actions: object[] = []
    navigation.addListener(
      '__unsafe_action__' as never,
      (({ data }: { data: { action: Record<string, unknown> } }) => {
        const { type, payload } = data.action
        actions.push(payload ? { type, payload } : { type })
      }) as never
    )
    return actions
  }

  const expectRequestOnTop = (tree: RenderAPI) => {
    expect(where()).toEqual([Stacks.TabStack, Stacks.ConnectionStack])
    expect(tree.queryByTestId('picker-route', hidden)).toBeNull()
  }

  const expectHome = (tree: RenderAPI) => {
    expect(where()).toEqual([Stacks.TabStack])
    expect(navigation.getCurrentRoute()?.name).toBe(Screens.Home)
    expect(tree.queryByTestId('home')).not.toBeNull()
    expect(tree.queryByTestId('proof-route', hidden)).toBeNull()
    expect(tree.queryByTestId('picker-route', hidden)).toBeNull()
  }

  const expectNothingSent = () => {
    expect(proofs.acceptRequest).not.toHaveBeenCalled()
    expect(proofs.declineRequest).not.toHaveBeenCalled()
    expect(proofs.sendProblemReport).not.toHaveBeenCalled()
    expect(errors.errors).toEqual([])
  }

  const expectShared = (paint: 'paint-new' | 'paint-old') => {
    const { attributes, predicates } = paintMatches()
    const colour = attributes.colour.find((found) => found.credentialId === paint)
    expect(jest.mocked(proofs.acceptRequest).mock.calls).toEqual([
      [
        {
          proofExchangeRecordId: 'proof-id',
          proofFormats: {
            indy: { attributes: { colour }, predicates: { shelf: predicates.shelf[0] }, selfAttestedAttributes: {} },
          },
        },
      ],
    ])
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    navigation = createNavigationContainerRef<ParamListBase>()
    errors = collectErrors()
    context = wiringContainer().context
    records = liveRecord()
    didAuthenticate = true
    const wallet = { records: paintWallet() }
    jest.mocked(networkContext.assertNetworkConnected).mockReturnValue(true)
    jest.mocked(useProofById).mockImplementation((id) => {
      const record = records.useRecord()
      return (id === record.id ? record : undefined) as DidCommProofExchangeRecord
    })
    jest.mocked(useConnectionById).mockReturnValue(connectionRecord())
    jest.mocked(useCredentials).mockReturnValue(wallet as never)
    jest.mocked(oob.findById).mockResolvedValue(null as never)
    jest.mocked(connections.findById).mockResolvedValue(connectionRecord())
    jest.mocked(proofs.findRequestMessage).mockResolvedValue(null as never)
    jest.mocked(proofs.getFormatData).mockResolvedValue(paintFormatData() as never)
    jest.mocked(proofs.getCredentialsForRequest).mockImplementation(async () => credentialsAnswer() as never)
  })

  afterEach(() => {
    errors.stop()
    jest.useRealTimers()
  })

  test('a choice swaps only the paint credential, and that one is shared', async () => {
    const tree = await mount()
    const before = shown(tree)
    expect(before).toEqual(expect.arrayContaining(['Paint New', 'green', 'Library', '>= 3']))

    await openPicker(tree)
    expect(shown(tree)).toEqual(before)
    await tapOldPaint(tree)

    expectRequestOnTop(tree)
    const swapped: Record<string, string> = { 'Paint New': 'Paint Old', green: 'blue' }
    expect(shown(tree)).toEqual(before.map((text) => swapped[text] ?? text))
    expectNothingSent()

    await share(tree)

    expectShared('paint-old')
  })

  test('a reopened picker marks the choice as selected', async () => {
    const tree = await mount()
    await openPicker(tree)
    expect(selectedStates(tree)).toEqual([true, false])
    await tapOldPaint(tree)

    await openPicker(tree)

    expect(selectedStates(tree)).toEqual([false, true])
  })

  test('backing out changes nothing, and a later reply from that picker is ignored', async () => {
    const tree = await mount()
    const before = shown(tree)
    await openPicker(tree)

    await act(async () => navigation.goBack())
    await moved()
    expectRequestOnTop(tree)
    expect(shown(tree)).toEqual(before)

    await act(async () => given('paint-old'))
    await waitForLateCalls()

    expectRequestOnTop(tree)
    expect(shown(tree)).toEqual(before)
    expectNothingSent()
    await share(tree)
    expectShared('paint-new')
  })

  test('a wallet lock removes both screens, and the choice is gone after unlocking', async () => {
    const tree = await mount()
    const before = shown(tree)
    expect(before).toContain('green')
    await openPicker(tree)
    await tapOldPaint(tree)
    expect(shown(tree)).toContain('blue')
    await openPicker(tree)
    expect(tree.queryByTestId('proof-route', hidden)).not.toBeNull()
    expect(tree.queryByTestId('picker-route', hidden)).not.toBeNull()

    await setUnlocked(tree, false)

    const expectRemoved = () => {
      expect(tree.queryByTestId('proof-route', hidden)).toBeNull()
      expect(tree.queryByTestId('picker-route', hidden)).toBeNull()
      expectNothingSent()
    }
    expectRemoved()
    await act(async () => given('paint-old'))
    await waitForLateCalls()
    expectRemoved()

    await setUnlocked(tree, true)
    expect(where()).toEqual([Stacks.TabStack])
    await openRequest()

    expect(shown(tree)).toEqual(before)
    await waitForLateCalls()
    expect(shown(tree)).toEqual(before)
    expectNothingSent()
  })

  test('a second tap before the first is drawn closes only the picker', async () => {
    const tree = await mount()
    const before = shown(tree)
    await openPicker(tree)
    const actions = dispatched()

    const card = tree.getByTestId(oldPaint)
    await act(async () => {
      fireEvent.press(card)
      fireEvent.press(card)
    })
    await moved()

    expect(actions).toEqual([{ type: 'GO_BACK' }])
    expectRequestOnTop(tree)
    const swapped: Record<string, string> = { 'Paint New': 'Paint Old', green: 'blue' }
    expect(shown(tree)).toEqual(before.map((text) => swapped[text] ?? text))
    expectNothingSent()
  })

  // The stack navigator stops a closing card from taking touches.
  test('a second tap after the first is drawn is not taken by the closing picker', async () => {
    const tree = await mount()
    await openPicker(tree)
    const actions = dispatched()

    const card = tree.getByTestId(oldPaint)
    fireEvent.press(card)
    expect(tree.queryAllByTestId(oldPaint, hidden)).toHaveLength(1)
    fireEvent.press(tree.getByTestId(oldPaint, hidden))
    await moved()

    expect(actions).toEqual([{ type: 'GO_BACK' }])
    expectRequestOnTop(tree)
    expect(shown(tree)).toContain('blue')
    expectNothingSent()
  })

  test.each([DidCommProofState.Declined, DidCommProofState.Abandoned])(
    'a request %s while the picker is open goes Home in one move',
    async (state) => {
      const tree = await mount()
      await openPicker(tree)
      expect(navigation.getCurrentRoute()?.name).toBe(Screens.ProofChangeCredential)
      const actions = dispatched()

      await act(async () => records.set(proofRecord(state)))
      await moved()

      const expectOneMove = () => {
        expect(actions).toEqual([
          { type: 'NAVIGATE', payload: { name: TabStacks.HomeStack, params: { screen: Screens.Home } } },
        ])
        expectHome(tree)
        expectNothingSent()
      }
      expectOneMove()
      await waitForLateCalls()
      expectOneMove()
    }
  )

  test.each([DidCommProofState.PresentationSent, DidCommProofState.Done])(
    'after a request reaches %s under the picker, it offers nothing to choose and nothing can be shared',
    async (state) => {
      const tree = await mount()
      await openPicker(tree)
      expect(tree.queryByTestId(testIdWithKey('Share'), hidden)).not.toBeNull()

      await act(async () => records.set(proofRecord(state)))
      await moved()
      const before = shown(tree)
      expect(before).toEqual(expect.arrayContaining(['Paint New', 'green', 'Library']))
      const picker = within(tree.getByTestId('picker-route'))
      expect(picker.queryByText('ProofRequest.NoCredentialsToChoose')).not.toBeNull()
      expect(picker.queryAllByTestId(/\/select:/)).toEqual([])
      await act(async () => navigation.goBack())
      await waitForLateCalls()

      expectRequestOnTop(tree)
      expect(shown(tree)).toEqual(before)
      expect(tree.queryByTestId(testIdWithKey('Share'), hidden)).toBeNull()
      expectNothingSent()
    }
  )
})
