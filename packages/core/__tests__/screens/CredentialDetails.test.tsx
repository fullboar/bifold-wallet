import { AnonCredsCredentialMetadataKey } from '@credo-ts/anoncreds'
import { useAgent, useCredentialById } from '@bifold/react-hooks'
import { DidCommCredentialExchangeRecord, DidCommCredentialRole, DidCommCredentialState } from '@credo-ts/didcomm'
import { useNavigation } from '@react-navigation/native'
import { cleanup, fireEvent, render, act, RenderAPI } from '@testing-library/react-native'
import React from 'react'
import Toast from 'react-native-toast-message'
import { container } from 'tsyringe'
import { Screens, Stacks } from '../../src/types/navigators'
import { StoreContext } from '../../src'
import { hiddenFieldValue } from '../../src/constants'
import CredentialDetails from '../../src/screens/CredentialDetails'
import { ToastType } from '../../src/components/toast/BaseToast'
import { TOKENS } from '../../src/container-api'
import { defaultHistoryEventsLogger, MainContainer } from '../../src/container-impl'
import { AgentShape, agentShapes, agentWithCredentials, expectNeverCalled } from '../helpers/agent'
import { BasicAppContext, CustomBasicAppContext } from '../helpers/app'
import { collectErrors, expectNowAndLater, navigationDoubles, press, settle, shown } from '../helpers/screen'
import { testDefaultState } from '../contexts/store'
import { testIdWithKey } from '../../src/utils/testable'
import { HistoryCardType } from '../../src/modules/history/types'

const buildCredentialExchangeRecord = () => {
  const testOpenVPCredentialRecord = new DidCommCredentialExchangeRecord({
    role: DidCommCredentialRole.Holder,
    protocolVersion: 'v1',
    threadId: '1',
    state: DidCommCredentialState.Done,
    createdAt: new Date('2020-01-01T00:00:00'),
    credentialAttributes: [
      {
        name: 'family_name',
        value: 'Last',
        toJSON: jest.fn(),
      },
      {
        name: 'given-name',
        value: 'First',
        toJSON: jest.fn(),
      },
      {
        name: 'postalCode',
        value: 'V1V1V1',
        toJSON: jest.fn(),
      },
    ],
  })
  testOpenVPCredentialRecord.credentials.push({
    credentialRecordType: 'anoncreds',
    credentialRecordId: '',
  })
  testOpenVPCredentialRecord.metadata.set(AnonCredsCredentialMetadataKey, {
    schemaId: 'Ui6HA36FvN83cEtmYYHxrn:2:unverified_person:0.1.0',
  })
  return testOpenVPCredentialRecord
}

jest.mock('@bifold/react-hooks')
jest.mock('react-native-localize', () => {
  return require('../../__mocks__/custom/react-native-localize')
})
jest.useRealTimers()

const mock_testOpenVPCredentialRecord = buildCredentialExchangeRecord()
const sharedAgent = jest.mocked(useAgent)()

/**
 * Given a credential has been accepted
 * And it is displayed in the list of credentials
 * When the holder taps on a credential
 * Then holder sees the contents of the VC in the credential detail screen
 *
 * VC Contents:
 *  Issuer Name
 *  Credential (Schema) Name
 *  Credential (Schema) Version
 *  Issue Date
 *  List of Claims/Attributes
 *  Attribute names are just capitalized name
 */
describe('CredentialDetails Screen', () => {
  afterEach(() => {
    cleanup()
  })

  beforeEach(() => {
    jest.clearAllMocks()
    ;(useAgent as jest.Mock).mockReturnValue({
      agent: {
        credentials: {
          getById: jest.fn().mockResolvedValue(mock_testOpenVPCredentialRecord),
        },
      },
    })
    // @ts-expect-error useCredentialById will be replaced with a mock which does have this method
    useCredentialById.mockReturnValue(mock_testOpenVPCredentialRecord)
  })

  describe('with a credential list item (CardLayout aries/overlays/branding/0.1)', () => {
    test('a credential name and issued by is displayed', async () => {
      const { findByText } = render(
        <BasicAppContext>
          <CredentialDetails
            navigation={useNavigation()}
            route={{ params: { credentialId: mock_testOpenVPCredentialRecord.id } } as any}
          ></CredentialDetails>
        </BasicAppContext>
      )

      const credentialName = await findByText('Unverified Person', { exact: false })
      const credentialIssuedBy = await findByText('CredentialDetails.IssuedBy')

      expect(credentialName).not.toBe(null)
      expect(credentialIssuedBy).not.toBe(null)
    })
  })

  describe('with a credential list item (CardLayout aries/overlays/branding/1.0)', () => {
    test('a credential name is displayed', async () => {
      const { findByText } = render(
        <BasicAppContext>
          <CredentialDetails
            navigation={useNavigation()}
            route={{ params: { credentialId: mock_testOpenVPCredentialRecord.id } } as any}
          ></CredentialDetails>
        </BasicAppContext>
      )

      const credentialName = await findByText('Unverified Person', { exact: false })

      expect(credentialName).not.toBe(null)
    })
  })

  test('a list of credential details is displayed, attribute names are human readable', async () => {
    const { findByText } = render(
      <BasicAppContext>
        <CredentialDetails
          navigation={useNavigation()}
          route={{ params: { credentialId: mock_testOpenVPCredentialRecord.id } } as any}
        ></CredentialDetails>
      </BasicAppContext>
    )

    const familyName = await findByText('Family Name', { exact: false })
    const givenName = await findByText('Given Name', { exact: false })
    const postalCode = await findByText('Postal Code', { exact: false })

    expect(familyName).not.toBe(null)
    expect(givenName).not.toBe(null)
    expect(postalCode).not.toBe(null)
  })

  test('a list of credential details is displayed, attribute values are hidden by default', async () => {
    const { findAllByText } = render(
      <BasicAppContext>
        <CredentialDetails
          navigation={useNavigation()}
          route={{ params: { credentialId: mock_testOpenVPCredentialRecord.id } } as any}
        ></CredentialDetails>
      </BasicAppContext>
    )

    const hiddenValues = await findAllByText(hiddenFieldValue)

    expect(hiddenValues).toHaveLength(3)
  })

  test('pressing the `Show` button un-hides an attribute value', async () => {
    const { queryByText, findAllByText } = render(
      <BasicAppContext>
        <CredentialDetails
          navigation={useNavigation()}
          route={{ params: { credentialId: mock_testOpenVPCredentialRecord.id } } as any}
        ></CredentialDetails>
      </BasicAppContext>
    )

    let showButtons = await findAllByText('Record.Show')
    let hiddenValues = await findAllByText(hiddenFieldValue)
    let familyName = await queryByText('Last', { exact: false })

    expect(showButtons).toHaveLength(3)
    expect(hiddenValues).toHaveLength(3)
    expect(familyName).toBe(null)

    fireEvent(showButtons[0], 'press')

    showButtons = await findAllByText('Record.Show')
    hiddenValues = await findAllByText(hiddenFieldValue)
    familyName = await queryByText('Last', { exact: false })

    expect(showButtons).toHaveLength(2)
    expect(hiddenValues).toHaveLength(2)
    expect(familyName).not.toBe(null)
  })

  test('pressing the `Hide all` button hides all un-hidden attribute values`', async () => {
    const { queryAllByText, findAllByText, findByText } = render(
      <BasicAppContext>
        <CredentialDetails
          navigation={useNavigation()}
          route={{ params: { credentialId: mock_testOpenVPCredentialRecord.id } } as any}
        ></CredentialDetails>
      </BasicAppContext>
    )

    let showButtons = await findAllByText('Record.Show')
    let hiddenValues = await findAllByText(hiddenFieldValue)

    expect(showButtons).toHaveLength(3)
    expect(hiddenValues).toHaveLength(3)

    for (const button of showButtons) {
      await act(async () => {
        fireEvent(button, 'press')
      })
    }

    showButtons = await queryAllByText('Record.Show')
    hiddenValues = await queryAllByText(hiddenFieldValue)

    expect(showButtons).toHaveLength(0)
    expect(hiddenValues).toHaveLength(0)

    const hideAllButton = await findByText('Record.HideAll')
    expect(hideAllButton).not.toBe(null)

    await act(async () => {
      fireEvent(hideAllButton, 'press')
    })

    showButtons = await findAllByText('Record.Show')
    hiddenValues = await findAllByText(hiddenFieldValue)

    expect(showButtons).toHaveLength(3)
    expect(hiddenValues).toHaveLength(3)
  })
  test('JSON Detail button exists when dev mode is enabled', async () => {
    const customState = {
      ...testDefaultState,
      preferences: {
        ...testDefaultState.preferences,
        developerModeEnabled: true,
      },
    }
    const tree = render(
      <BasicAppContext>
        <StoreContext.Provider
          value={[
            customState,
            () => {
              return
            },
          ]}
        >
          <CredentialDetails
            navigation={useNavigation()}
            route={{ params: { credentialId: mock_testOpenVPCredentialRecord.id } } as any}
          ></CredentialDetails>
        </StoreContext.Provider>
      </BasicAppContext>
    )
    const jsonDetailsButton = tree.getByTestId(testIdWithKey('JSONDetails'))
    expect(jsonDetailsButton).not.toBeNull()
  })

  test('JSON Details button does not exist when dev mode is disabled', async () => {
    const customState = {
      ...testDefaultState,
      preferences: {
        ...testDefaultState.preferences,
        developerModeEnabled: false,
      },
    }
    const tree = render(
      <BasicAppContext>
        <StoreContext.Provider
          value={[
            customState,
            () => {
              return
            },
          ]}
        >
          <CredentialDetails
            navigation={useNavigation()}
            route={{ params: { credentialId: mock_testOpenVPCredentialRecord.id } } as any}
          ></CredentialDetails>
        </StoreContext.Provider>
      </BasicAppContext>
    )
    expect(() => tree.getByTestId(testIdWithKey('JSONDetails'))).toThrow()
  })

  test('JSON Details button navigates', async () => {
    const navigate = jest.fn()
    const navigation = { navigate } as any
    const credential = mock_testOpenVPCredentialRecord

    const customState = {
      ...testDefaultState,
      preferences: {
        ...testDefaultState.preferences,
        developerModeEnabled: true,
      },
    }
    const tree = render(
      <BasicAppContext>
        <StoreContext.Provider
          value={[
            customState,
            () => {
              return
            },
          ]}
        >
          <CredentialDetails
            navigation={navigation}
            route={{ params: { credentialId: mock_testOpenVPCredentialRecord.id } } as any}
          />
        </StoreContext.Provider>
      </BasicAppContext>
    )
    const jsonDetailsButton = await tree.findByTestId(testIdWithKey('JSONDetails'))

    await act(async () => {
      fireEvent.press(jsonDetailsButton)
      expect(navigation.navigate).toHaveBeenCalledWith(Stacks.ContactStack, {
        screen: Screens.JSONDetails,
        params: { jsonBlob: credential },
      })
    })
  })

  test('Isseud date is displayed when dev mode is enabled', async () => {
    const customState = {
      ...testDefaultState,
      preferences: {
        ...testDefaultState.preferences,
        developerModeEnabled: true,
      },
    }
    const tree = render(
      <BasicAppContext>
        <StoreContext.Provider
          value={[
            customState,
            () => {
              return
            },
          ]}
        >
          <CredentialDetails
            navigation={useNavigation()}
            route={{ params: { credentialId: mock_testOpenVPCredentialRecord.id } } as any}
          ></CredentialDetails>
        </StoreContext.Provider>
      </BasicAppContext>
    )
    const issuedDate = await tree.findByTestId(testIdWithKey('IssuedDate'))
    expect(issuedDate).not.toBeNull()
  })
  test('Issued date is not displayed when dev mode is disabled', async () => {
    const customState = {
      ...testDefaultState,
      preferences: {
        ...testDefaultState.preferences,
        developerModeEnabled: false,
      },
    }
    const tree = render(
      <BasicAppContext>
        <StoreContext.Provider
          value={[
            customState,
            () => {
              return
            },
          ]}
        >
          <CredentialDetails
            navigation={useNavigation()}
            route={{ params: { credentialId: mock_testOpenVPCredentialRecord.id } } as any}
          ></CredentialDetails>
        </StoreContext.Provider>
      </BasicAppContext>
    )
    await expect(tree.findByTestId(testIdWithKey('IssuedDate'))).rejects.toThrow()
  })
})

const storedCredential = (id: string, recordTypes: string[]) => {
  const record = new DidCommCredentialExchangeRecord({
    id,
    threadId: `${id}-thread`,
    connectionId: 'issuer-connection',
    state: DidCommCredentialState.Done,
    role: DidCommCredentialRole.Holder,
    protocolVersion: 'v2',
    credentials: recordTypes.map((credentialRecordType) => ({
      credentialRecordType,
      credentialRecordId: 'stored-credential',
    })),
  })
  record.metadata.set(AnonCredsCredentialMetadataKey, {
    schemaId: 'Ui6HA36FvN83cEtmYYHxrn:2:member_card:0.1.0',
    schemaName: 'Member Card',
  })
  return record
}

describe('removing a credential', () => {
  let doubles: ReturnType<typeof navigationDoubles>
  let raised: ReturnType<typeof collectErrors>
  let toast: jest.SpyInstance
  let pop: jest.Mock
  let records: Map<string, DidCommCredentialExchangeRecord>

  const recordFor = async (id: string) => {
    const record = records.get(id)
    if (!record) throw new Error(`no record ${id}`)
    return record
  }

  const setUpAgent = (shape: AgentShape) => {
    const built = agentWithCredentials(shape)
    built.didcomm.getById.mockImplementation(recordFor)
    built.didcomm.deleteById.mockImplementation(async (id: string) => {
      await recordFor(id)
    })
    jest.mocked(useAgent).mockReturnValue({ agent: built.agent } as never)
    return built
  }

  const historySetTo = (on: boolean) => {
    const saveHistory = jest.fn(async () => undefined)
    const context = new MainContainer(container.createChildContainer()).init()
    context.container.registerInstance(TOKENS.HISTORY_ENABLED, on)
    context.container.registerInstance(TOKENS.HISTORY_EVENTS_LOGGER, {
      ...defaultHistoryEventsLogger,
      logAttestationRemoved: on,
    })
    context.container.registerInstance(TOKENS.FN_LOAD_HISTORY, () => ({ saveHistory }))
    return { context, saveHistory }
  }

  const expectStillShown = (tree: RenderAPI) => {
    expect(tree.getByTestId(testIdWithKey('IssuerName'))).toHaveTextContent(
      'CredentialDetails.IssuedBy issuer-connection'
    )
  }

  const renderDetails = async (context?: ReturnType<typeof historySetTo>['context']) => {
    const screen = (
      <CredentialDetails
        navigation={{ ...doubles.navigation, pop } as never}
        route={{ params: { credentialId: 'credential-being-removed' } } as never}
      />
    )
    const tree = render(
      context ? (
        <CustomBasicAppContext container={context}>{screen}</CustomBasicAppContext>
      ) : (
        <BasicAppContext>{screen}</BasicAppContext>
      )
    )
    await settle()
    expectStillShown(tree)
    return tree
  }

  const askToRemove = async (tree: RenderAPI) => {
    expect(shown(tree, 'ConfirmRemoveButton')).toBe(false)
    await press(tree, 'RemoveFromWallet')
    expect(shown(tree, 'ConfirmRemoveButton')).toBe(true)
  }

  const confirmRemoval = async (tree: RenderAPI) => {
    await askToRemove(tree)
    await press(tree, 'ConfirmRemoveButton')
  }

  const expectStayed = () => {
    expect(pop).not.toHaveBeenCalled()
    expect(toast).not.toHaveBeenCalled()
    doubles.expectWentNowhere()
  }

  const expectRemovedAndLeft = () => {
    expect(pop.mock.calls).toEqual([[]])
    expect(toast.mock.calls).toEqual([[{ type: ToastType.Success, text1: 'CredentialDetails.CredentialRemoved' }]])
    expect(raised.errors).toEqual([])
    doubles.expectWentNowhere()
  }

  beforeEach(() => {
    jest.clearAllMocks()
    jest.useFakeTimers()
    doubles = navigationDoubles(useNavigation())
    raised = collectErrors()
    toast = jest.spyOn(Toast, 'show').mockImplementation(() => {})
    pop = jest.fn()
    records = new Map([
      ['another-credential', storedCredential('another-credential', ['w3c'])],
      ['credential-being-removed', storedCredential('credential-being-removed', ['w3c'])],
    ])
  })

  afterEach(() => {
    cleanup()
    toast.mockRestore()
    doubles.restore()
    raised.stop()
    jest.useRealTimers()
    jest.mocked(useAgent).mockReturnValue(sharedAgent)
  })

  test.each(agentShapes)('%s: confirming deletes the credential, then leaves and shows the toast', async (shape) => {
    const { didcomm, topLevel } = setUpAgent(shape)
    let finishDeleting = () => {}
    didcomm.deleteById.mockImplementationOnce(async (id: string) => {
      await recordFor(id)
      await new Promise<void>((resolve) => {
        finishDeleting = resolve
      })
    })
    const tree = await renderDetails()
    await askToRemove(tree)
    expect(didcomm.deleteById).not.toHaveBeenCalled()

    await press(tree, 'ConfirmRemoveButton')

    await expectNowAndLater(() => {
      expect(didcomm.deleteById.mock.calls).toEqual([['credential-being-removed']])
      expectStayed()
    })

    finishDeleting()
    await settle()

    expect(pop.mock.calls).toEqual([[]])
    expect(toast).not.toHaveBeenCalled()

    await settle(1_000)

    await expectNowAndLater(() => {
      expectRemovedAndLeft()
      expect(didcomm.deleteById).toHaveBeenCalledTimes(1)
      expect(didcomm.update).not.toHaveBeenCalled()
      expectNeverCalled(topLevel)
    })
  })

  test('asks first, and cancelling deletes nothing', async () => {
    const { didcomm } = setUpAgent('didcomm only')
    const tree = await renderDetails()
    await askToRemove(tree)

    await press(tree, 'CancelRemoveButton')

    await expectNowAndLater(() => {
      expect(shown(tree, 'ConfirmRemoveButton')).toBe(false)
      expect(didcomm.deleteById).not.toHaveBeenCalled()
      expect(raised.errors).toEqual([])
      expectStayed()
    })
  })

  test.each(agentShapes)('%s: a failed removal reports error 1032 once and stays', async (shape) => {
    const { didcomm, topLevel } = setUpAgent(shape)
    didcomm.deleteById.mockImplementation(async (id: string) => {
      await recordFor(id)
      throw new Error('delete failed')
    })
    const tree = await renderDetails()

    await confirmRemoval(tree)

    await expectNowAndLater(() => {
      expect(raised.errors).toHaveLength(1)
      expect(raised.errors[0]).toMatchObject({
        code: 1032,
        title: 'Error.Title1032',
        description: 'Error.Message1032',
        message: 'delete failed',
      })
      expect(didcomm.deleteById.mock.calls).toEqual([['credential-being-removed']])
      expect(shown(tree, 'ConfirmRemoveButton')).toBe(true)
      expectNeverCalled(topLevel)
      expectStayed()
    })
  })

  test.each([
    ['an anoncreds entry', ['anoncreds'], true],
    ['a w3c entry, then an anoncreds one', ['w3c', 'anoncreds'], true],
    ['an anoncreds entry, then a w3c one, with history off', ['anoncreds', 'w3c'], false],
  ])('does not start a removal that cannot finish, for %s', async (_, recordTypes, historyIsOn) => {
    const { didcomm } = setUpAgent('didcomm only')
    records.set('credential-being-removed', storedCredential('credential-being-removed', recordTypes))
    const { context, saveHistory } = historySetTo(historyIsOn)
    const tree = await renderDetails(context)

    await confirmRemoval(tree)

    await expectNowAndLater(() => {
      expect(didcomm.deleteById).not.toHaveBeenCalled()
      expect(saveHistory).not.toHaveBeenCalled()
      expect(raised.errors).toHaveLength(1)
      expect(raised.errors[0]).toMatchObject({
        code: 1032,
        title: 'Error.Title1032',
        description: 'Error.Message1032',
        message: 'Unsupported credential record type: anoncreds',
      })
      expectStillShown(tree)
      expectStayed()
    })
  })

  test.each([
    ['no stored entries', []],
    ['a record type this package does not know', ['custom']],
  ])('still deletes a credential with %s', async (_, recordTypes) => {
    const { didcomm } = setUpAgent('didcomm only')
    records.set('credential-being-removed', storedCredential('credential-being-removed', recordTypes))
    const { context, saveHistory } = historySetTo(true)
    const tree = await renderDetails(context)

    await confirmRemoval(tree)
    await settle(1_000)

    await expectNowAndLater(() => {
      expect(didcomm.deleteById.mock.calls).toEqual([['credential-being-removed']])
      expect(saveHistory.mock.calls).toEqual([
        [
          {
            type: HistoryCardType.CardRemoved,
            message: 'Member Card',
            createdAt: expect.any(Date),
            correspondenceId: 'credential-being-removed',
            correspondenceName: 'issuer-connection',
          },
        ],
      ])
      expectRemovedAndLeft()
    })
  })
})
