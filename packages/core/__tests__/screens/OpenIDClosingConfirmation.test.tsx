import { useAgent } from '@bifold/react-hooks'
import { render } from '@testing-library/react-native'
import React from 'react'

import CommonRemoveModal from '../../src/components/modals/CommonRemoveModal'
import OpenIDCredentialDetails from '../../src/modules/openid/screens/OpenIDCredentialDetails'
import OpenIDCredentialOffer from '../../src/modules/openid/screens/OpenIDCredentialOffer'
import OpenIDProofPresentation from '../../src/modules/openid/screens/OpenIDProofPresentation'
import { OpenIDCredentialType } from '../../src/modules/openid/types'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import { routeNavigation } from '../helpers/routeNavigation'
import { collectErrors, press, settle, shown, waitForLateCalls } from '../helpers/screen'
import { employeeCard } from './fixtures/openid-credentials'
import { pexRequest } from './fixtures/openid-proof-requests'
import { testW3cCredentialRecord } from './fixtures/w3c-proof-request'

// The preset's mock drops a hidden modal's children, which iOS keeps until it is dismissed.
jest.unmock('react-native/Libraries/Modal/Modal')

// The shared mock returns a new `i18n` on every call, and the details screen has an effect that depends on it.
const mockT = (key: string) => key
const mockI18n = { language: 'en', t: mockT }
jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: mockT, i18n: mockI18n }),
  initReactI18next: { type: '3rdParty', init: jest.fn() },
}))

const declineKeys = {
  open: 'DeclineCredentialOffer',
  cancel: 'CancelDeclineButton',
  confirm: 'ConfirmDeclineButton',
} as const

describe('an OpenID confirmation that is still closing', () => {
  let moves: ReturnType<typeof routeNavigation>
  let apis: ReturnType<typeof addOpenIdApis>
  let raised: ReturnType<typeof collectErrors>

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    moves = routeNavigation()
    apis = addOpenIdApis(useAgent(), [employeeCard, testW3cCredentialRecord])
    raised = collectErrors()
  })

  afterEach(() => {
    apis.remove()
    raised.stop()
    jest.useRealTimers()
  })

  test.each([
    {
      name: 'credential offer',
      Screen: OpenIDCredentialOffer,
      params: { credential: testW3cCredentialRecord },
      ...declineKeys,
    },
    {
      name: 'proof request',
      Screen: OpenIDProofPresentation,
      params: { credential: pexRequest() },
      ...declineKeys,
    },
    {
      name: 'credential details',
      Screen: OpenIDCredentialDetails,
      params: { credentialId: employeeCard.id, type: OpenIDCredentialType.SdJwtVc },
      open: 'RemoveFromWallet',
      cancel: 'CancelRemoveButton',
      confirm: 'ConfirmRemoveButton',
    } as const,
  ])('on the $name does nothing when its buttons are pressed', async ({ Screen, params, open, cancel, confirm }) => {
    const Component = Screen as React.ComponentType<any>
    const tree = render(
      <BasicAppContext>
        <Component navigation={moves.navigation} route={{ params }} />
      </BasicAppContext>
    )
    await settle()
    const visible = () => tree.UNSAFE_getByType(CommonRemoveModal).props.visible

    await press(tree, open)
    await press(tree, cancel)
    expect(visible()).toBe(false)
    expect(shown(tree, confirm)).toBe(true)

    await press(tree, cancel)
    expect(visible()).toBe(false)
    await press(tree, confirm)
    await waitForLateCalls()

    expect(visible()).toBe(false)
    moves.expectNoOtherMoves()
    Object.values(apis.deleteById).forEach((deleteById) => expect(deleteById).not.toHaveBeenCalled())
    expect(apis.acceptPresentation).not.toHaveBeenCalled()
    expect(apis.store).not.toHaveBeenCalled()
    expect(raised.errors).toEqual([])
  })
})
