---
'@bifold/core': patch
---

The proof request screen is reworked as a ViewModel and a view. Its name and props are unchanged. What differs:

- A credential picker reply that arrives after its question has closed is ignored.
- A request that ended elsewhere returns Home only once.
- "Done" pressed while a cancel is still being sent goes Home through the parent of the `useNavigation()` hook instead of the parent of the `navigation` prop.
- A failed deletion of a one-time connection and a failed invitation lookup are now logged as warnings, with the error's class name, instead of being left unhandled.
