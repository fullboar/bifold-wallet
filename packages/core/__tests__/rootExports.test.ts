import { Agent } from '@credo-ts/core'
import { TFunction } from 'i18next'

import * as root from '../src'
import {
  BifoldLogger,
  ChooseCredentialReply,
  ChooseCredentialRequest,
  ConnectionActions,
  ConnectionServices,
  ConnectionView,
  createConnectionServices,
  createCredentialOfferServices,
  createProofCredentialLookup,
  createProofRequestServices,
  CredentialCardGen,
  CredentialCardProps,
  CredentialErrors,
  CredentialOfferAcceptView,
  CredentialOfferActions,
  CredentialOfferResult,
  CredentialOfferServices,
  CredentialOfferView,
  CredentialPickerActions,
  CredentialPickerView,
  FeatureFailure,
  ProofRequestAcceptView,
  ProofRequestActions,
  ProofRequestResult,
  ProofRequestServices,
  ProofRequestView,
  toAttestationFailure,
  useConnectionViewModel,
  useCredentialOfferAcceptViewModel,
  useCredentialOfferViewModel,
  useCredentialPickerViewModel,
  useProofRequestAcceptViewModel,
  useProofRequestViewModel,
} from '../src'
import SourceCredentialCardGen, {
  CredentialCardProps as SourceCredentialCardProps,
} from '../src/components/misc/CredentialCardGen'
import SourceConnectionView from '../src/features/connection/ConnectionView'
import { createConnectionServices as sourceConnectionServices } from '../src/features/connection/createConnectionServices'
import * as connection from '../src/features/connection/useConnectionViewModel'
import SourceCredentialOfferAcceptView from '../src/features/credential-offer-accept/CredentialOfferAcceptView'
import * as offerAccept from '../src/features/credential-offer-accept/useCredentialOfferAcceptViewModel'
import { createCredentialOfferServices as sourceOfferServices } from '../src/features/credential-offer/createCredentialOfferServices'
import SourceCredentialOfferScreen from '../src/features/credential-offer/CredentialOfferScreen'
import * as offer from '../src/features/credential-offer/useCredentialOfferViewModel'
import SourceCredentialPickerScreen from '../src/features/credential-picker/CredentialPickerScreen'
import * as picker from '../src/features/credential-picker/useCredentialPickerViewModel'
import { Failure } from '../src/features/failure'
import SourceProofRequestAcceptView from '../src/features/proof-request-accept/ProofRequestAcceptView'
import * as proofAccept from '../src/features/proof-request-accept/useProofRequestAcceptViewModel'
import { createProofCredentialLookup as sourceCredentialLookup } from '../src/features/proof-request/createProofCredentialLookup'
import { createProofRequestServices as sourceProofServices } from '../src/features/proof-request/createProofRequestServices'
import SourceProofRequestScreen from '../src/features/proof-request/ProofRequestScreen'
import * as proofRequest from '../src/features/proof-request/useProofRequestViewModel'
import { toAttestationFailure as sourceAttestationFailure } from '../src/hooks/attestation-failure'
import { CredentialErrors as SourceCredentialErrors } from '../src/types/credentials'

// The type exports the root already had. `yarn typecheck` fails if one goes.
export type {
  AnimatedComponents,
  AttestationKind,
  AttestationMonitor,
  AttestationProvider,
  AttestationResult,
  BannerMessage,
  BannerSectionProps,
  BifoldAgent,
  CacheDataFile,
  Config,
  ContactStackParams,
  Container,
  CredentialListFooterProps,
  CredentialProvisioningMonitor,
  DeepPartial,
  DismissiblePopupModalProps,
  FN_ATTESTATION_GET_CHALLENGE,
  FN_ATTESTATION_GET_JWT,
  FN_HISTORY_MANAGER,
  FN_ONBOARDING_DONE,
  FN_PIN_HASH_ALGORITHM,
  GenericFn,
  GetAttestationChallengeData,
  GetAttestationJWTData,
  GetAttestationJWTPayload,
  HistoryEventsLoggerConfig,
  IAssets,
  IBrandColors,
  IButton,
  IColorPalette,
  IErrorColors,
  IFontAttributes,
  IGrayscaleColors,
  IInlineInputMessage,
  IInputAttributes,
  IInputs,
  INotificationColors,
  IRefreshOrchestrator,
  ISVGAssets,
  ISemanticColors,
  ISpacing,
  ITabTheme,
  ITextTheme,
  ITheme,
  IVersionCheckService,
  IndyLedgerConfig,
  IndyLedgerFileSystem,
  IndyLedgerJSON,
  IndyLedgersRecord,
  InlineMessageProps,
  LoginAttemptState,
  MigrationState,
  NotificationItemType,
  NotificationReturnType,
  NotificationStackParams,
  NotificationsInputProps,
  OnboardingStackParams,
  OnboardingStackProps,
  OnboardingState,
  OnboardingStyleSheet,
  OnboardingTask,
  PersistentState,
  PreferencesState,
  ReducerAction,
  RenderProps,
  ScanCameraProps,
  ScreenLayoutConfig,
  SplashProps,
  State,
  TokenMapping,
  TourStep,
  ToursState,
  VersionInfo,
  WalletSecret,
  basicMessageCustomMetadata,
  credentialCustomMetadata,
} from '../src'

type Equals<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false
type Assert<T extends true> = T

export type ExportedTypes = [
  Assert<Equals<ConnectionActions, connection.ConnectionActions>>,
  Assert<Equals<ConnectionServices, connection.ConnectionServices>>,
  Assert<Equals<CredentialOfferActions, offer.CredentialOfferActions>>,
  Assert<Equals<CredentialOfferServices, offer.CredentialOfferServices>>,
  Assert<Equals<CredentialOfferResult, offer.CredentialOfferResult>>,
  Assert<Equals<ProofRequestActions, proofRequest.ProofRequestOutcomeActions & proofAccept.ProofRequestAcceptActions>>,
  Assert<
    Equals<
      keyof ProofRequestActions,
      | 'onShared'
      | 'onDeclined'
      | 'onCancelled'
      | 'onEndedElsewhere'
      | 'onFailed'
      | 'onChooseCredential'
      | 'onViewJson'
      | 'onDone'
      | 'onLeft'
    >
  >,
  Assert<Equals<ProofRequestServices, proofRequest.ProofRequestServices>>,
  Assert<Equals<ProofRequestResult, proofRequest.ProofRequestResult>>,
  Assert<Equals<ChooseCredentialRequest, proofRequest.ChooseCredentialRequest>>,
  Assert<Equals<ChooseCredentialReply, proofRequest.ChooseCredentialReply>>,
  Assert<Equals<CredentialPickerActions, picker.CredentialPickerActions>>,
  Assert<Equals<FeatureFailure<'load' | 'share'>, Failure<'load' | 'share'>>>,
  Assert<Equals<CredentialCardProps, SourceCredentialCardProps>>,
  // What each builder leaves to the app.
  Assert<Equals<ReturnType<typeof createConnectionServices>, ConnectionServices>>,
  Assert<Equals<ReturnType<typeof createCredentialOfferServices>, Omit<CredentialOfferServices, 'resolveOcaBundle'>>>,
  Assert<
    Equals<
      ReturnType<typeof createProofRequestServices>,
      Omit<ProofRequestServices, 'resolveOcaBundle' | 'getCredentialsForRequest'>
    >
  >,
  Assert<Equals<ReturnType<typeof createProofCredentialLookup>, ProofRequestServices['getCredentialsForRequest']>>,
]

// Never called: it only has to type check, with a plain `Agent` and no cast.
export const buildServices = (
  agent: Agent,
  logger: BifoldLogger,
  t: TFunction<'translation', undefined>,
  resolveOcaBundle: CredentialOfferServices['resolveOcaBundle']
) => {
  const getCredentialsForRequest = createProofCredentialLookup({ agent, t, groupByReferent: false })
  const connectionServices: ConnectionServices = createConnectionServices(agent)
  const offerServices: CredentialOfferServices = {
    ...createCredentialOfferServices(agent, logger),
    resolveOcaBundle,
  }
  const proofRequestServices: ProofRequestServices = {
    ...createProofRequestServices(agent),
    resolveOcaBundle,
    getCredentialsForRequest,
  }

  return { connectionServices, offerServices, proofRequestServices }
}

// Never called. An app has no card type to name, so it reaches a card through its ViewModel.
export const hasRevokedCard = (
  request: ReturnType<typeof useProofRequestViewModel>,
  pickerModel: ReturnType<typeof useCredentialPickerViewModel>
) =>
  [...request.missingCards, ...request.heldCards, ...pickerModel.cards].some((card) =>
    card.errors.includes(CredentialErrors.Revoked)
  )

describe('what the package root exports', () => {
  test.each([
    ['ConnectionView', ConnectionView, SourceConnectionView],
    ['useConnectionViewModel', useConnectionViewModel, connection.useConnectionViewModel],
    ['createConnectionServices', createConnectionServices, sourceConnectionServices],
    ['CredentialOfferView', CredentialOfferView, SourceCredentialOfferScreen],
    ['useCredentialOfferViewModel', useCredentialOfferViewModel, offer.useCredentialOfferViewModel],
    ['createCredentialOfferServices', createCredentialOfferServices, sourceOfferServices],
    ['CredentialOfferAcceptView', CredentialOfferAcceptView, SourceCredentialOfferAcceptView],
    [
      'useCredentialOfferAcceptViewModel',
      useCredentialOfferAcceptViewModel,
      offerAccept.useCredentialOfferAcceptViewModel,
    ],
    ['ProofRequestView', ProofRequestView, SourceProofRequestScreen],
    ['useProofRequestViewModel', useProofRequestViewModel, proofRequest.useProofRequestViewModel],
    ['createProofRequestServices', createProofRequestServices, sourceProofServices],
    ['createProofCredentialLookup', createProofCredentialLookup, sourceCredentialLookup],
    ['ProofRequestAcceptView', ProofRequestAcceptView, SourceProofRequestAcceptView],
    ['useProofRequestAcceptViewModel', useProofRequestAcceptViewModel, proofAccept.useProofRequestAcceptViewModel],
    ['CredentialPickerView', CredentialPickerView, SourceCredentialPickerScreen],
    ['useCredentialPickerViewModel', useCredentialPickerViewModel, picker.useCredentialPickerViewModel],
    ['CredentialCardGen', CredentialCardGen, SourceCredentialCardGen],
    ['toAttestationFailure', toAttestationFailure, sourceAttestationFailure],
  ])('%s is the one its feature defines', (_, exported, defined) => {
    expect(defined).toBeInstanceOf(Function)
    expect(exported).toBe(defined)
  })

  test('CredentialErrors has the members and values an app relies on', () => {
    const members = Object.entries(CredentialErrors).filter(([name]) => Number.isNaN(Number(name)))

    expect(CredentialErrors).toBe(SourceCredentialErrors)
    expect(members).toEqual([
      ['Revoked', 0],
      ['NotInWallet', 1],
      ['PredicateError', 2],
    ])
  })

  // A name that is gone, or one that was not meant to be added, changes this list.
  test('has this list of values', () => {
    expect(Object.keys(root).sort()).toMatchSnapshot()
  })
})
