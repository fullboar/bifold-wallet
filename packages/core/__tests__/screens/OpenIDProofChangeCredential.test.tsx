import { useAgent } from '@bifold/react-hooks'
import { useNavigation } from '@react-navigation/native'
import { render, within } from '@testing-library/react-native'
import React from 'react'

import { setOpenId4VcCredentialMetadata } from '../../src/modules/openid/metadata'
import OpenIDProofChangeCredential from '../../src/modules/openid/screens/OpenIDProofChangeCredential'
import { CredentialDisplay } from '../../src/modules/openid/types'
import { bifoldTheme } from '../../src/theme'
import { testIdWithKey } from '../../src/utils/testable'
import { BasicAppContext } from '../helpers/app'
import { addOpenIdApis } from '../helpers/openid'
import { routeNavigation } from '../helpers/routeNavigation'
import { collectErrors, expectNowAndLater, navigationDoubles, press, settle } from '../helpers/screen'
import { drivingLicence, employeeCard, stubMdocParsing } from './fixtures/openid-credentials'
import { testW3cCredentialRecord } from './fixtures/w3c-proof-request'

// Without a name of its own, the licence's card reads the same as the identity card's.
setOpenId4VcCredentialMetadata(drivingLicence, {
  credential: { display: [{ name: 'Driving Licence' } as CredentialDisplay] },
  issuer: { id: 'https://licensing.example' },
})

const altCredIDs = [
  { id: drivingLicence.id, claimFormat: 'first-format' },
  { id: employeeCard.id, claimFormat: 'second-format' },
  { id: testW3cCredentialRecord.id, claimFormat: 'third-format' },
]

describe('OpenIDProofChangeCredential', () => {
  let moves: ReturnType<typeof routeNavigation>
  let hook: ReturnType<typeof navigationDoubles>
  let apis: ReturnType<typeof addOpenIdApis>
  let raised: ReturnType<typeof collectErrors>
  let mdocParsing: ReturnType<typeof stubMdocParsing>
  let onCredChange: jest.Mock

  const renderScreen = (route: object) =>
    render(
      <BasicAppContext>
        <OpenIDProofChangeCredential navigation={moves.navigation as never} route={route as never} />
      </BasicAppContext>
    )

  const renderPicker = async () => {
    const params = { inputDescriptorID: 'employment', selectedCredID: employeeCard.id, altCredIDs, onCredChange }
    const tree = renderScreen({ params })
    await settle()
    return tree
  }

  const expectNothingElse = (...except: jest.Mock[]) => {
    moves.expectNoOtherMoves(...except)
    hook.expectWentNowhere()
    expect(raised.errors).toEqual([])
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    onCredChange = jest.fn()
    mdocParsing = stubMdocParsing()
    moves = routeNavigation()
    hook = navigationDoubles(useNavigation())
    apis = addOpenIdApis(useAgent(), [employeeCard, testW3cCredentialRecord, drivingLicence])
    raised = collectErrors()
  })

  afterEach(() => {
    mdocParsing.mockRestore()
    hook.restore()
    apis.remove()
    raised.stop()
    jest.useRealTimers()
  })

  test('lists the alternatives in the order given and marks the selected one', async () => {
    const tree = await renderPicker()

    const rows = tree.getAllByTestId(new RegExp(testIdWithKey('select:')))
    expect(rows.map((row) => row.props.testID)).toEqual(altCredIDs.map(({ id }) => testIdWithKey(`select:${id}`)))
    expect(rows.map((row) => within(row).getByTestId(testIdWithKey('CredentialName')).props.children)).toEqual([
      'Driving Licence',
      'Employee Card',
      'Credential',
    ])
    expect(tree.getByText('ProofRequest.AvailableCards')).toBeTruthy()

    const [licenceRow, employeeRow, identityRow] = rows
    expect(employeeRow).toHaveStyle(bifoldTheme.SelectedCredTheme)
    expect(licenceRow).not.toHaveStyle({ borderWidth: 5 })
    expect(identityRow).not.toHaveStyle({ borderWidth: 5 })
    expect(onCredChange).not.toHaveBeenCalled()
    expectNothingElse()
  })

  test('choosing one reports its id, the entry and the claim format given for it, then goes back', async () => {
    const tree = await renderPicker()

    await press(tree, `select:${testW3cCredentialRecord.id}`)

    await expectNowAndLater(() => {
      expect(onCredChange.mock.calls).toEqual([
        [{ inputDescriptorID: 'employment', id: testW3cCredentialRecord.id, claimFormat: 'third-format' }],
      ])
      expect(moves.goBack).toHaveBeenCalledTimes(1)
      expectNothingElse(moves.goBack)
    })
  })

  test('without route params it throws', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => {})

    expect(() => renderScreen({})).toThrow('Change credential route params were not set properly')

    expectNothingElse()
    consoleError.mockRestore()
  })
})
