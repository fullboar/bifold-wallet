export type TourFacts = {
  /** The app setting `enableTours`. */
  isEnabledByApp: boolean | undefined
  /** The user's switch, `state.tours.enableTours`. */
  isEnabledByUser: boolean | undefined
  /** This tour's own seen flag. */
  hasBeenSeen: boolean | undefined
}

// A missing setting or switch counts as off, and a missing seen flag as not seen.
export const isTourDue = (facts: TourFacts): boolean =>
  Boolean(facts.isEnabledByApp && facts.isEnabledByUser && !facts.hasBeenSeen)
