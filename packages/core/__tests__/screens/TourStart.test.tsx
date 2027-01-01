import { useCredentialById, useCredentials, useProofById, useProofs } from '@bifold/react-hooks'
import { DidCommCredentialExchangeRecord } from '@credo-ts/didcomm'
import { useNavigation } from '@react-navigation/native'
import { act, cleanup, fireEvent, render } from '@testing-library/react-native'
import fs from 'fs'
import path from 'path'
import React from 'react'
import { container } from 'tsyringe'

import { TOKENS } from '../../src/container-api'
import { MainContainer } from '../../src/container-impl'
import { DispatchAction } from '../../src/contexts/reducers/store'
import { StoreContext } from '../../src/contexts/store'
import CredentialOffer from '../../src/screens/CredentialOffer'
import Home from '../../src/screens/Home'
import ListCredentials from '../../src/screens/ListCredentials'
import ProofRequest from '../../src/screens/ProofRequest'
import { Tours } from '../../src/types/state'
import { BaseTourID } from '../../src/types/tour'
import { testIdWithKey } from '../../src/utils/testable'
import { testDefaultState } from '../contexts/store'
import { CustomBasicAppContext } from '../helpers/app'

jest.mock('react-native/Libraries/EventEmitter/NativeEventEmitter')

let mockIsFocused = true
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('../../__mocks__/@react-navigation/native'),
  useIsFocused: () => mockIsFocused,
}))

// One object for every render, so a screen's tour effect only reruns when something else changes.
const mockTour = { start: jest.fn(), stop: jest.fn() }
jest.mock('../../src/contexts/tour/tour-context', () => ({
  ...jest.requireActual('../../src/contexts/tour/tour-context'),
  useTour: () => mockTour,
}))

jest.useFakeTimers()

const fixture = JSON.parse(fs.readFileSync(path.join(__dirname, '../fixtures/degree-credential.json'), 'utf8'))
const credential = new DidCommCredentialExchangeRecord({ ...fixture, createdAt: new Date(fixture.createdAt) })
// A pending request with no connection, from the shared react-hooks mock.
const proofId = '5658ee3f-04dc-487a-8524-3e070c820b8e'

type Setup = {
  isEnabledByApp?: boolean
  tours?: Partial<Tours>
}

const toursStore = (tours: Partial<Tours> = {}) => {
  const dispatch = jest.fn()
  const state = { ...testDefaultState, tours: { ...testDefaultState.tours, enableTours: true, ...tours } }

  return { value: [state, dispatch] as React.ContextType<typeof StoreContext>, dispatch }
}

const mount = async (Screen: React.FC, { isEnabledByApp = true, tours }: Setup = {}) => {
  const app = new MainContainer(container.createChildContainer()).init()
  app.container.registerInstance(TOKENS.CONFIG, { ...app.resolve(TOKENS.CONFIG), enableTours: isEnabledByApp })
  const store = toursStore(tours)
  const element = (value: React.ContextType<typeof StoreContext>) => (
    <CustomBasicAppContext container={app}>
      <StoreContext.Provider value={value}>
        <Screen />
      </StoreContext.Provider>
    </CustomBasicAppContext>
  )
  const tree = render(element(store.value))
  await act(async () => {})

  // Keeps the same dispatch, so its calls add up across renders.
  const update = async (next: Partial<Tours> = {}) => {
    const [state] = toursStore({ ...tours, ...next }).value
    tree.rerender(element([state, store.dispatch]))
    await act(async () => {})
  }

  return { tree, update, dispatch: store.dispatch }
}

const otherFlags = {
  seenHomeTour: true,
  seenCredentialsTour: true,
  seenCredentialOfferTour: true,
  seenProofRequestTour: true,
}

const screens = [
  {
    name: 'CredentialOffer',
    Screen: () => <CredentialOffer credentialId={credential.id} navigation={useNavigation()} />,
    tourId: BaseTourID.CredentialOfferTour,
    seenFlag: 'seenCredentialOfferTour',
    markSeen: DispatchAction.UPDATE_SEEN_CREDENTIAL_OFFER_TOUR,
  },
  {
    name: 'ProofRequest',
    Screen: () => <ProofRequest proofId={proofId} navigation={useNavigation()} />,
    tourId: BaseTourID.ProofRequestTour,
    seenFlag: 'seenProofRequestTour',
    markSeen: DispatchAction.UPDATE_SEEN_PROOF_REQUEST_TOUR,
  },
  {
    name: 'ListCredentials',
    Screen: () => <ListCredentials />,
    tourId: BaseTourID.CredentialsTour,
    seenFlag: 'seenCredentialsTour',
    markSeen: DispatchAction.UPDATE_SEEN_CREDENTIALS_TOUR,
  },
  {
    name: 'Home',
    Screen: () => <Home route={{} as never} navigation={useNavigation() as never} />,
    tourId: BaseTourID.HomeTour,
    seenFlag: 'seenHomeTour',
    markSeen: DispatchAction.UPDATE_SEEN_HOME_TOUR,
  },
]

beforeEach(() => {
  jest.clearAllMocks()
  mockIsFocused = true
  // @ts-expect-error the shared react-hooks mock has this method
  useCredentialById.mockReturnValue(credential)
})

afterEach(() => {
  cleanup()
})

describe.each(screens)('the tour on $name', ({ Screen, tourId, seenFlag, markSeen }) => {
  // Every other tour is seen, so a screen that reads another tour's flag does not start.
  const due: Partial<Tours> = { ...otherFlags, seenToursPrompt: true, [seenFlag]: false }
  const expectStarted = (dispatch: jest.Mock) => {
    expect(mockTour.start.mock.calls).toEqual([[tourId]])
    expect(dispatch.mock.calls).toEqual([[{ type: markSeen, payload: [true] }]])
  }
  const expectNotStarted = (dispatch: jest.Mock) => {
    expect(mockTour.start).not.toHaveBeenCalled()
    expect(dispatch).not.toHaveBeenCalled()
  }

  test('starts once and is marked seen', async () => {
    const { dispatch, update } = await mount(Screen, { tours: due })

    await update()

    expectStarted(dispatch)
  })

  test.each([
    ['the app turns tours off', { isEnabledByApp: false, tours: due }, true],
    ['the user turns tours off', { tours: { ...due, enableTours: false } }, true],
    // Only this screen's flag is set, so a screen that reads another tour's flag starts.
    ['it has been seen', { tours: { seenToursPrompt: true, [seenFlag]: true } }, true],
    ['the screen is not focused', { tours: due }, false],
  ])('does not start when %s', async (_, setup, isFocused) => {
    mockIsFocused = isFocused

    const { dispatch } = await mount(Screen, setup)

    expectNotStarted(dispatch)
  })

  test('starts when the mounted screen gains focus', async () => {
    mockIsFocused = false
    const { dispatch, update } = await mount(Screen, { tours: due })

    mockIsFocused = true
    await update()

    expectStarted(dispatch)
  })

  test.each([
    ['the user turns tours on', { enableTours: false }, { enableTours: true }],
    ['its seen flag is cleared', { [seenFlag]: true }, { [seenFlag]: false }],
  ])('starts on the mounted screen when %s', async (_, before, after) => {
    const { dispatch, update } = await mount(Screen, { tours: { ...due, ...before } })
    expectNotStarted(dispatch)

    await update(after)

    expectStarted(dispatch)
  })
})

describe('the credential offer tour', () => {
  const [offerScreen] = screens

  test('waits until there is an offer to show', async () => {
    jest.mocked(useCredentials).mockReturnValue({ records: [], loading: true })
    jest.mocked(useCredentialById).mockReturnValue(undefined)
    const due: Partial<Tours> = { ...otherFlags, seenToursPrompt: true, seenCredentialOfferTour: false }
    const { dispatch, update } = await mount(offerScreen.Screen, { tours: due })
    expect(mockTour.start).not.toHaveBeenCalled()
    expect(dispatch).not.toHaveBeenCalled()

    jest.mocked(useCredentials).mockReturnValue({ records: [credential], loading: false })
    jest.mocked(useCredentialById).mockReturnValue(credential)
    await update()

    expect(mockTour.start.mock.calls).toEqual([[offerScreen.tourId]])
    expect(dispatch.mock.calls).toEqual([[{ type: offerScreen.markSeen, payload: [true] }]])
  })
})

describe('the proof request tour', () => {
  const requestScreen = screens[1]
  const findProof = jest.mocked(useProofById).getMockImplementation()!

  afterEach(() => {
    jest.mocked(useProofs).mockReturnValue({ records: [], loading: false })
    jest.mocked(useProofById).mockImplementation(findProof)
  })

  test('waits until there is a request to show', async () => {
    jest.mocked(useProofs).mockReturnValue({ records: [], loading: true })
    jest.mocked(useProofById).mockReturnValue(undefined)
    const due: Partial<Tours> = { ...otherFlags, seenToursPrompt: true, seenProofRequestTour: false }
    const { dispatch, update } = await mount(requestScreen.Screen, { tours: due })
    expect(mockTour.start).not.toHaveBeenCalled()
    expect(dispatch).not.toHaveBeenCalled()

    jest.mocked(useProofs).mockReturnValue({ records: [], loading: false })
    await update()
    expect(mockTour.start).not.toHaveBeenCalled()
    expect(dispatch).not.toHaveBeenCalled()

    jest.mocked(useProofById).mockImplementation(findProof)
    await update()

    expect(mockTour.start.mock.calls).toEqual([[requestScreen.tourId]])
    expect(dispatch.mock.calls).toEqual([[{ type: requestScreen.markSeen, payload: [true] }]])
  })
})

describe.each(screens.filter(({ name }) => name === 'Home' || name === 'ListCredentials'))(
  'leaving $name',
  ({ Screen, tourId }) => {
    test('stops the running tour', async () => {
      const { tree } = await mount(Screen, { tours: { seenToursPrompt: true } })
      expect(mockTour.start.mock.calls).toEqual([[tourId]])
      expect(mockTour.stop).not.toHaveBeenCalled()

      tree.unmount()

      expect(mockTour.stop).toHaveBeenCalledTimes(1)
    })
  }
)

describe('the tour prompt on Home', () => {
  const home = screens[3]
  const due: Partial<Tours> = { seenToursPrompt: false, seenHomeTour: false }
  const prompt = testIdWithKey('Primary')
  const set = (type: DispatchAction, value: boolean) => [{ type, payload: [value] }]

  test('shows instead of starting the tour when it has not been answered', async () => {
    const { tree, dispatch } = await mount(home.Screen, { tours: due })

    expect(tree.queryByTestId(prompt)).not.toBeNull()
    expect(mockTour.start).not.toHaveBeenCalled()
    expect(dispatch).not.toHaveBeenCalled()
  })

  test.each([
    ['the app turns tours off', { isEnabledByApp: false, tours: due }, true],
    ['the user turns tours off', { tours: { ...due, enableTours: false } }, true],
    ['the tour has been seen', { tours: { ...due, seenHomeTour: true } }, true],
    ['the screen is not focused', { tours: due }, false],
  ])('does not show when %s', async (_, setup, isFocused) => {
    mockIsFocused = isFocused

    const { tree } = await mount(home.Screen, setup)

    expect(tree.queryByTestId(prompt)).toBeNull()
  })

  test('starts the tour when the prompt turns out to be answered', async () => {
    const { dispatch, update } = await mount(home.Screen, { tours: due })

    await update({ seenToursPrompt: true })

    expect(mockTour.start.mock.calls).toEqual([[home.tourId]])
    expect(dispatch.mock.calls).toEqual([set(DispatchAction.UPDATE_SEEN_HOME_TOUR, true)])
  })

  test('turns tours on and starts the tour when accepted', async () => {
    const { tree, dispatch } = await mount(home.Screen, { tours: due })

    fireEvent.press(tree.getByTestId(prompt))

    expect(tree.queryByTestId(prompt)).toBeNull()
    expect(mockTour.start.mock.calls).toEqual([[home.tourId]])
    expect(dispatch.mock.calls).toEqual([
      set(DispatchAction.UPDATE_SEEN_HOME_TOUR, true),
      set(DispatchAction.ENABLE_TOURS, true),
      set(DispatchAction.UPDATE_SEEN_TOUR_PROMPT, true),
    ])
  })

  test.each(['Secondary', 'Dismiss'])('turns tours off when the user presses %s', async (button) => {
    const { tree, dispatch } = await mount(home.Screen, { tours: due })

    fireEvent.press(tree.getByTestId(testIdWithKey(button)))

    expect(tree.queryByTestId(prompt)).toBeNull()
    expect(mockTour.start).not.toHaveBeenCalled()
    expect(dispatch.mock.calls).toEqual([
      set(DispatchAction.ENABLE_TOURS, false),
      set(DispatchAction.UPDATE_SEEN_TOUR_PROMPT, true),
    ])
  })
})
