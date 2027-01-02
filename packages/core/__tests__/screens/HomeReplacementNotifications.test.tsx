import { useAgent, useBasicMessages, useCredentialByState, useProofByState } from '@bifold/react-hooks'
import { useNavigation } from '@react-navigation/native'
import { act, fireEvent, render, renderHook, RenderAPI } from '@testing-library/react-native'
import React, { PropsWithChildren } from 'react'
import Toast from 'react-native-toast-message'
import { container } from 'tsyringe'

import { Container, TOKENS } from '../../src/container-api'
import { MainContainer } from '../../src/container-impl'
import * as notificationHooks from '../../src/hooks/notifications'
import { OpenIDCredentialRecord, toOpenIDCredentialLite } from '../../src/modules/openid/credentialRecord'
import { declineReplacementByNewId } from '../../src/modules/openid/hooks/useDeclineReplacement'
import { credentialRegistry } from '../../src/modules/openid/refresh/registry'
import { OpenIDCustomNotificationType } from '../../src/modules/openid/refresh/types'
// eslint-disable-next-line import/no-named-as-default
import Home from '../../src/screens/Home'
import { Screens, Stacks } from '../../src/types/navigators'
import { testIdWithKey } from '../../src/utils/testable'
import { CustomBasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import { navigationDoubles, settle } from '../helpers/screen'
import { walletNotifications } from '../helpers/walletReplacementTap'
import { contractorCard, employeeCard } from './fixtures/openid-credentials'
import {
  testW3cCredentialRecord as employeeReplacement,
  testW3cCredentialRecord2 as contractorReplacement,
} from './fixtures/w3c-proof-request'

// The shared mock drops the values, so every card would read the same.
jest.mock('react-i18next', () => {
  const shared = jest.requireActual('react-i18next')
  const { i18n } = shared.useTranslation()
  const t = (key: string, options?: { cardName?: string }) => (options?.cardName ? `${key}:${options.cardName}` : key)

  return { ...shared, useTranslation: () => ({ t, i18n }) }
})

const EMPLOYEE = 'OpenIDNotification.CredentialRefresh.Title:Employee Card'
const CONTRACTOR = 'OpenIDNotification.CredentialRefresh.Title:Contractor card'

const offerFor = (credential: OpenIDCredentialRecord) => [
  Stacks.ConnectionStack,
  { screen: Screens.OpenIDCredentialOffer, params: { credential } },
]

describe('replacement notifications on Home', () => {
  let context: Container
  let apis: ReturnType<typeof addOpenIdApis>
  let doubles: ReturnType<typeof navigationDoubles>
  let restores: Array<() => void>
  const showToast = jest.spyOn(Toast, 'show')
  const navigate = jest.mocked(useNavigation().navigate)
  const none: never[] = []
  const noMessages = { records: none }

  const override = (double: unknown, implementation: () => unknown) => {
    const mock = double as jest.Mock
    const original = mock.getMockImplementation()
    mock.mockImplementation(implementation)
    restores.push(() => (original ? mock.mockImplementation(original) : mock.mockReset()))
  }

  const wrapper = ({ children }: PropsWithChildren) => (
    <CustomBasicAppContext container={context}>{children}</CustomBasicAppContext>
  )

  const renderHome = async () => {
    const tree = render(<Home route={{} as any} navigation={{} as any} />, { wrapper })
    await settle()
    return tree
  }

  const queue = async (held: OpenIDCredentialRecord, replacement: OpenIDCredentialRecord) => {
    act(() => {
      credentialRegistry.getState().markExpiredWithReplacement(held.id, toOpenIDCredentialLite(replacement))
    })
    // Long enough to give the next one a later date, which puts it first.
    await settle(1000)
  }

  const renderHomeWithBoth = async () => {
    const tree = await renderHome()
    await queue(employeeCard, employeeReplacement)
    await queue(contractorCard, contractorReplacement)
    return tree
  }

  const cards = (tree: RenderAPI) => tree.queryAllByTestId(testIdWithKey('OpenIDNotificationPressable'))

  const pressCard = async (tree: RenderAPI, title: string) => {
    fireEvent.press(tree.getByText(title))
    await settle()
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    credentialRegistry.getState().reset()
    showToast.mockImplementation(jest.fn())
    restores = []
    apis = addOpenIdApis(useAgent(), [employeeCard, contractorCard])
    doubles = navigationDoubles(useNavigation() as any)
    override(useBasicMessages, () => noMessages)
    override(useCredentialByState, () => none)
    override(useProofByState, () => none)

    const replacements = [employeeReplacement, contractorReplacement]
    context = new MainContainer(container.createChildContainer()).init()
    context.container.registerInstance(TOKENS.UTIL_REFRESH_ORCHESTRATOR, {
      resolveFull: (id: string) => replacements.find((record) => record.id === id),
    } as never)
  })

  afterEach(() => {
    restores.forEach((restore) => restore())
    doubles.restore()
    apis.remove()
    jest.clearAllTimers()
    jest.useRealTimers()
  })

  afterAll(() => showToast.mockRestore())

  describe("in Bifold's list", () => {
    test('adds a named card for each replacement queued while it is on screen', async () => {
      const tree = await renderHome()
      expect(cards(tree)).toHaveLength(0)

      await queue(employeeCard, employeeReplacement)
      expect(cards(tree)).toHaveLength(1)
      expect(tree.getByText(EMPLOYEE)).toBeTruthy()

      await queue(contractorCard, contractorReplacement)
      expect(cards(tree)).toHaveLength(2)
      expect(tree.getByText(EMPLOYEE)).toBeTruthy()
      expect(tree.getByText(CONTRACTOR)).toBeTruthy()
    })

    test("opens each card's own replacement", async () => {
      const tree = await renderHomeWithBoth()

      await pressCard(tree, EMPLOYEE)
      await pressCard(tree, CONTRACTOR)

      expect(navigate.mock.calls).toEqual([offerFor(employeeReplacement), offerFor(contractorReplacement)])
      expect(showToast).not.toHaveBeenCalled()
    })

    test('removes a declined card, and the one that stays keeps its name and replacement', async () => {
      const tree = await renderHomeWithBoth()
      expect(tree.getByText(EMPLOYEE)).toBeTruthy()
      expect(tree.getByText(CONTRACTOR)).toBeTruthy()

      act(() => declineReplacementByNewId(contractorReplacement.id))
      await settle()

      expect(cards(tree)).toHaveLength(1)
      expect(tree.queryByText(CONTRACTOR)).toBeNull()
      await pressCard(tree, EMPLOYEE)
      expect(navigate.mock.calls).toEqual([offerFor(employeeReplacement)])
    })
  })

  describe('in a wallet that handles the tap itself', () => {
    const openMyOffer = jest.fn()
    const showMyNotReady = jest.fn()
    const useWalletNotifications = walletNotifications({ openMyOffer, showMyNotReady })

    const handleTaps = () =>
      context.container.registerInstance(TOKENS.NOTIFICATIONS, {
        ...context.resolve(TOKENS.NOTIFICATIONS),
        useNotifications: useWalletNotifications,
      })

    test("hands the wallet the pressed card's replacement and leaves Bifold's navigation alone", async () => {
      handleTaps()
      const tree = await renderHomeWithBoth()

      await pressCard(tree, EMPLOYEE)

      expect(openMyOffer.mock.calls).toEqual([[employeeReplacement]])
      expect(showMyNotReady).not.toHaveBeenCalled()
      expect(showToast).not.toHaveBeenCalled()
      doubles.expectWentNowhere()
    })

    test('tells the wallet when the pressed replacement is not ready, and shows no toast', async () => {
      handleTaps()
      context.container.registerInstance(TOKENS.UTIL_REFRESH_ORCHESTRATOR, { resolveFull: () => undefined } as never)
      const tree = await renderHomeWithBoth()

      await pressCard(tree, EMPLOYEE)

      expect(showMyNotReady.mock.calls).toEqual([[]])
      expect(openMyOffer).not.toHaveBeenCalled()
      expect(showToast).not.toHaveBeenCalled()
      doubles.expectWentNowhere()
    })

    test('changes only a replacement row that has an id, and keeps the same list between renders', async () => {
      const replacementRow = (metadata: { oldId?: string; replacementId?: string }) => ({
        type: OpenIDCustomNotificationType.CredentialReplacementAvailable,
        metadata,
        onPressAction: jest.fn(),
      })
      const unrelated = { type: OpenIDCustomNotificationType.CredentialExpired, metadata: { replacementId: 'other' } }
      const withoutId = replacementRow({ oldId: 'held' })
      const withEmptyId = replacementRow({ replacementId: '' })
      const usable = replacementRow({ replacementId: 'replacement' })
      const rows = [unrelated, withoutId, withEmptyId, usable]
      const source = jest.spyOn(notificationHooks, 'useNotifications').mockReturnValue(rows)
      restores.push(() => source.mockRestore())
      const props = { openIDUri: 'openid-credential-offer://' }

      const { result, rerender } = renderHook(() => useWalletNotifications(props), { wrapper })
      await settle()
      const first = result.current
      rerender({})

      expect(source).toHaveBeenLastCalledWith(props)
      expect(result.current).toBe(first)
      expect(first[0]).toBe(unrelated)
      expect(first[1]).toBe(withoutId)
      expect(first[2]).toBe(withEmptyId)
      expect(first[3]).not.toBe(usable)
    })
  })
})
