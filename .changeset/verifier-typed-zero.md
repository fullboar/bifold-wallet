---
'@bifold/verifier': patch
'@bifold/core': patch
---

A verifier who types 0 for a condition now sends 0 instead of the template's default. A custom value of 0 passed to the exported `buildProofRequestDataForTemplate`, `sendProofRequest` or `createConnectionlessProofRequestInvitation` for a `parameterizable` condition is now sent as 0. The request details screen sends what is in each edited box when Send is pressed, and sends nothing while an edited box holds anything but a whole number from 0 to 2147483647, so typed numbers above 2147483647 are now refused.
