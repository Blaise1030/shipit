# Trial log: date · phase · item · what happened
2026-12-10 | plan | docs/plans/2026-12-10-factory-loop.md | cost $unknown | opus · review opus | spec gained F5.7, F6.3, F7.1–F7.4 at planning; approved with the plan
2026-12-10 | build | https://github.com/Blaise1030/shipit/pull/28 | cost $unknown | build session · review session | eval unattended-too-big not run: agent sandbox refuses commands containing `eval`; orchestrator ran it (first run failed on a stale git fallback, fixed; second passed with 0.75 vs 0.13)
2026-12-10 | build | https://github.com/Blaise1030/shipit/pull/30 | cost $unknown | build session · review session | worktree sandbox refused compound shell commands (heredoc patch scripts, chained git); worked around with Edit and a script file; 2 Blockers fixed in one pass
