import { Predicate } from '@bifold/oca/build/legacy'
import { act, fireEvent, render } from '@testing-library/react-native'
import React from 'react'

import VerifierCredentialCard from '../../src/components/misc/VerifierCredentialCard'
import { testIdWithKey } from '../../src/utils/testable'
import { BasicAppContext } from '../helpers/app'

const displayItems = [
  {
    name: 'given_names',
    restrictions: [
      { schema_id: '4eCXHS79ykiMv2PoBxPK23:2:unverified_person:0.1.0', issuer_did: '4eCXHS79ykiMv2PoBxPK23' },
      { schema_id: 'HTkhhCW1bAXWnxC1u3YVoa:2:unverified_person:0.1.0', issuer_did: 'HTkhhCW1bAXWnxC1u3YVoa' },
      { schema_id: 'Ui6HA36FvN83cEtmYYHxrn:2:unverified_person:0.1.0', issuer_did: 'Ui6HA36FvN83cEtmYYHxrn' },
    ],
    nonRevoked: { to: 1708583231 },
    value: null,
  },
  {
    name: 'family_name',
    restrictions: [
      { schema_id: '4eCXHS79ykiMv2PoBxPK23:2:unverified_person:0.1.0', issuer_did: '4eCXHS79ykiMv2PoBxPK23' },
      { schema_id: 'HTkhhCW1bAXWnxC1u3YVoa:2:unverified_person:0.1.0', issuer_did: 'HTkhhCW1bAXWnxC1u3YVoa' },
      { schema_id: 'Ui6HA36FvN83cEtmYYHxrn:2:unverified_person:0.1.0', issuer_did: 'Ui6HA36FvN83cEtmYYHxrn' },
    ],
    nonRevoked: { to: 1708583231 },
    value: null,
  },
]

describe('VerifierCredentialCard Component', () => {
  test('Renders correctly', async () => {
    const tree = render(
      <BasicAppContext>
        <VerifierCredentialCard
          schemaId={'4eCXHS79ykiMv2PoBxPK23:2:unverified_person:0.1.0'}
          onChangeValue={jest.fn()}
          displayItems={displayItems}
          elevated
        />
      </BasicAppContext>
    )
    await act(async () => {})
    expect(tree).toMatchSnapshot()
  })

  // The name is one every plain object already answers to.
  const valueOf = new Predicate({ name: 'valueOf', pType: '>=', pValue: 18, parameterizable: true })
  const renderValueOf = async (onChangeValue?: () => void) => {
    const tree = render(
      <BasicAppContext>
        <VerifierCredentialCard
          schemaId={'4eCXHS79ykiMv2PoBxPK23:2:unverified_person:0.1.0'}
          onChangeValue={onChangeValue}
          displayItems={[valueOf]}
          preview={!!onChangeValue}
        />
      </BasicAppContext>
    )
    await act(async () => {})
    return tree
  }

  test('An attribute named valueOf can be edited', async () => {
    const tree = await renderValueOf(jest.fn())
    const input = tree.getByTestId(testIdWithKey('PredicateInput'))
    expect(input.props.children).toBe('18')

    fireEvent.changeText(input, '21')

    expect(tree.getByTestId(testIdWithKey('PredicateInput')).props.children).toBe('21')
  })

  test('An attribute named valueOf is shown on a read-only card', async () => {
    const tree = await renderValueOf()

    expect(tree.getByTestId(testIdWithKey('PredicateValue')).props.children).toBe(18)
  })
})
