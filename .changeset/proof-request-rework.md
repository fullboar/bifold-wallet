---
'@bifold/core': patch
---

The proof request screen is now built from a ViewModel and a View. A credential picker reply that arrives after its question has closed is now ignored, and a request that ended elsewhere returns Home only once. A failed deletion of a one-time connection and a failed invitation lookup are now logged instead of being left unhandled.
