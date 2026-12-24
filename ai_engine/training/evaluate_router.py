"""
Evaluation & Training Export Utility for JM Vertex AI Action Routing.

Validates TaskPlanner + SemanticMatcher against `jm_vertex_actions_dataset.jsonl`
and exports xLAM/Qwen-compatible tool-calling SFT training records.
"""

import json
import os
import sys
import time

REPO_ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
if REPO_ROOT not in sys.path:
    sys.path.insert(0, REPO_ROOT)

from ai_engine.nlp.semantic_matcher import SemanticMatcher
from ai_engine.planner.task_planner import TaskPlanner
from ai_engine.schemas.command_schema import CommandRequest

DATASET_PATH = os.path.join(os.path.dirname(__file__), "jm_vertex_actions_dataset.jsonl")


def load_dataset(path: str = DATASET_PATH):
    with open(path, "r", encoding="utf-8") as fh:
        return [json.loads(line) for line in fh if line.strip()]


def evaluate_pipeline():
    rows = load_dataset()
    planner = TaskPlanner()
    matcher = SemanticMatcher()

    planner_hits = 0
    matcher_hits = 0
    t0 = time.perf_counter()

    for row in rows:
        cmd = row["instruction"]
        expected_actions = [s["action"] for s in row["steps"]]
        plan = planner.process_command(CommandRequest(text=cmd))
        actual_actions = [s.action for s in (plan.steps or [])]

        if actual_actions and set(expected_actions).issubset(set(actual_actions) | {plan.intent}):
            planner_hits += 1

        sem = matcher.predict_intent(cmd)
        if sem.get("status") == "recognized":
            matcher_hits += 1

    elapsed_ms = (time.perf_counter() - t0) * 1000
    print(f"Evaluated {len(rows)} commands in {elapsed_ms:.1f}ms ({elapsed_ms / max(len(rows), 1):.2f}ms/cmd)")
    print(f"Planner action-coverage hits: {planner_hits}/{len(rows)}")
    print(f"SemanticMatcher recognized:   {matcher_hits}/{len(rows)}")


def export_xlam_sft(output_path: str):
    rows = load_dataset()
    with open(output_path, "w", encoding="utf-8") as out:
        for row in rows:
            record = {
                "messages": [
                    {
                        "role": "system",
                        "content": "You are JM Vertex Desktop Companion Planner. Convert the user's Windows automation request into a JSON PlanStep array.",
                    },
                    {"role": "user", "content": row["instruction"]},
                    {
                        "role": "assistant",
                        "content": json.dumps({"intent": row["intent"], "steps": row["steps"]}, ensure_ascii=False),
                    },
                ]
            }
            out.write(json.dumps(record, ensure_ascii=False) + "\n")


if __name__ == "__main__":
    evaluate_pipeline()
