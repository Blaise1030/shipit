#!/usr/bin/env python3
"""Collect .eval-compare/<pack>.json results into one JSON for the comparison report.

Usage: python3 evals/compare_data.py [work_dir] > data.json
Per case: each pack's score, the no-plugin baseline (shipit's without arm), and per-grader pass counts
with a short excerpt of the judge's evidence for every run.
"""
import json, os, sys

work = sys.argv[1] if len(sys.argv) > 1 else os.path.join(os.path.dirname(__file__), "..", ".eval-compare")
packs = ["shipit", "superpowers", "mattpocock"]
out = {"packs": [], "cases": {}}

def arm_summary(runs):
    graders = {}
    for run in runs:
        for g in run.get("graders", []):
            if g.get("withOnly"):
                continue
            d = graders.setdefault(g["name"], {"pass": 0, "n": 0, "weight": g.get("weight", 1), "evidence": []})
            d["n"] += 1
            d["pass"] += 1 if g.get("passed") else 0
            ev = g.get("evidence") or ""
            d["evidence"].append({"passed": bool(g.get("passed")), "text": ev[-900:] if isinstance(ev, str) else ""})
    cost = sum((r.get("costUsd") or 0) for r in runs)
    return graders, cost

for p in packs:
    f = os.path.join(work, f"{p}.json")
    if not os.path.exists(f):
        continue
    data = json.load(open(f))
    out["packs"].append(p)
    for c in data["cases"]:
        case = out["cases"].setdefault(c["name"], {"scores": {}, "graders": {}, "cost": {}})
        a = c["aggregates"]
        case["scores"][p] = a.get("score")
        g, cost = arm_summary(c["arms"].get("with", []))
        case["graders"][p] = g
        case["cost"][p] = cost
        if p == "shipit":
            case["scores"]["baseline"] = a.get("scoreWithout")
            g, cost = arm_summary(c["arms"].get("without", []))
            case["graders"]["baseline"] = g
            case["cost"]["baseline"] = cost

json.dump(out, sys.stdout, indent=1)
