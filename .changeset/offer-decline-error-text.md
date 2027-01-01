---
'@bifold/core': patch
---

A failed decline of a credential offer now says it was about the credential offer. From the offer's notification it reports error 1025 instead of 1028, so an app that matches on the code of this error sees 1025. The French texts of 1025 and 1028 were the wrong way round and have traded places.
