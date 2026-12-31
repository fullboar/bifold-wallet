export type TourFacts = {
  /** The app setting `enableTours`. */
  isEnabledByApp: boolean | undefined
  /** The user's switch, `state.tours.enableTours`. */
  isEnabledByUser: boolean
  /** This tour's own seen flag. */
  hasBeenSeen: boolean
}

// A missing app setting counts as off.
export const isTourDue = (facts: TourFacts): boolean =>
  Boolean(facts.isEnabledByApp && facts.isEnabledByUser && !facts.hasBeenSeen)
