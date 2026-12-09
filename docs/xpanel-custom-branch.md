# xpanel custom build branch

This branch (`custom/spike`) is a local downstream branch of
[MHSanaei/3x-ui](https://github.com/MHSanaei/3x-ui) used by the xpanel fork.

- Purpose: validate fork/CI/sync feasibility before xpanel-specific changes.
- Upstream base: `main` (GPL-3.0). See `LICENSE`.
- No functional changes are made by this commit; it only marks the branch.

Upstream sync policy: merge `upstream/main` into `custom/spike` (never rebase
published history), then cherry-pick xpanel patches when needed.
