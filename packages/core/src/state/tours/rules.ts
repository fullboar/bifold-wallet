export type TourFacts = {
  /** The app setting `enableTours`. */
  isEnabledByApp: boolean | undefined
  /** The user's switch, `state.tours.enableTours`. */
  isEnabledByUser: boolean
  /** This tour's own seen flag. */
  hasBeenSeen: boolean
}

export const isTourDue = (facts: TourFacts): boolean =>
  Boolean(facts.isEnabledByApp && facts.isEnabledByUser && !facts.hasBeenSeen)
