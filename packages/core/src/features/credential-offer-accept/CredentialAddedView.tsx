import React from 'react'

import CredentialOfferAcceptView, { CredentialOfferAcceptViewProps } from './CredentialOfferAcceptView'

type CredentialAddedViewProps = {
  visible: boolean
  onDone: () => void
  animations: CredentialOfferAcceptViewProps['animations']
}

// Neither runs: there is no record to restore, and nothing to wait for or leave.
const services = { fillCredentialMetadata: async () => {} }
const onLeft = () => {}

/** The accept view as a confirmation, for a caller without an exchange record. */
const CredentialAddedView: React.FC<CredentialAddedViewProps> = (props) => (
  <CredentialOfferAcceptView {...props} credentialId="" confirmationOnly services={services} onLeft={onLeft} />
)

export default CredentialAddedView
