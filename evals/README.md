# Evals

Behaviour evals for the shipit skills, run with `claude plugin eval`. Each case runs twice: with the plugin and without it, and the report shows the difference.

`_shared/repo.sh` builds the small practice repo each case starts in (`--no-sdlc` leaves out its SDLC conventions doc).

Run a cheap smoke pass first, then the full suite:

```
claude plugin eval . --scaffold --allow-tools Bash Write Edit --runs 1 --max-cost-usd 5
claude plugin eval . --scaffold --allow-tools Bash Write Edit
```

No cases are written yet.
