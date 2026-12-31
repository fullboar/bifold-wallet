---
'@bifold/core': patch
---

A proof request whose condition compares with 0, such as `age >= 0`, can now be answered, and a claim whose value is the number 0 is compared instead of always failing. The credential card on the proof request and change-credential screens shows the 0 in the condition. A claim or condition value that is only whitespace no longer counts as 0.
