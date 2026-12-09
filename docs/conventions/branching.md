# Branching

- **Branch names:** `feat/<slug>` for features, `fix/<slug>` for fixes, `docs/<slug>` or `chore/<slug>` otherwise. `<slug>` is short kebab-case.
- **Base:** `main`.
- **PR target:** `main`.
- **Building on unmerged work:** don't. A slice that depends on another waits until that slice's PR is merged, then branches from `main`.
