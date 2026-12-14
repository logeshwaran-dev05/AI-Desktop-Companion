"""Tests for multi-step sequential orchestration and inter-step context passing."""

import unittest
from unittest.mock import MagicMock

from api.orchestrator import TaskOrchestrator
from windows_automation.schemas import ExecutionResult, VerificationEvidence


class TestMultiStepOrchestration(unittest.TestCase):
    def setUp(self):
        self.mock_adapter = MagicMock()
        self.orchestrator = TaskOrchestrator()
        self.orchestrator.adapter = self.mock_adapter

    def test_email_multistep_passes_captured_text_and_asks_recipient(self):
        def fake_execute(step, task_id, authorization, timeout_seconds=10.0):
            details = {}
            if step.action == "capture_ai_response":
                details = {"captured_text": "Dear Manager, I am requesting leave tomorrow."}
            return ExecutionResult(
                action_id=f"act_{step.step_id}",
                task_id=task_id,
                status="completed",
                verification_status="verified",
                started_at="2026-11-26T20:00:00Z",
                completed_at="2026-11-26T20:00:01Z",
                duration_ms=10,
                verification=VerificationEvidence(
                    verified=True,
                    method=step.action,
                    verification_status="verified",
                    details=details,
                ),
            )

        self.mock_adapter.execute_plan_step.side_effect = fake_execute

        task = self.orchestrator.run_command(
            "ask gpt to write an email to my manager",
        )

        self.assertEqual(task["status"], "completed")
        self.assertEqual(self.mock_adapter.execute_plan_step.call_count, 5)
        # Step 5 (clipboard_paste) must receive captured_text from Step 3
        paste_call_step = self.mock_adapter.execute_plan_step.call_args_list[4].kwargs["step"]
        self.assertEqual(paste_call_step.action, "clipboard_paste")
        self.assertEqual(paste_call_step.parameters.get("text"), "Dear Manager, I am requesting leave tomorrow.")
        self.assertTrue(task.get("requires_clarification"))
        self.assertIn("whom", (task.get("clarification_question") or "").lower())

    def test_batch_download_executes_cleanly(self):
        self.mock_adapter.execute_plan_step.return_value = ExecutionResult(
            action_id="act_dl",
            task_id="t_dl",
            status="completed",
            verification_status="verified",
            started_at="2026-11-26T20:00:00Z",
            completed_at="2026-11-26T20:00:01Z",
            duration_ms=10,
            verification=VerificationEvidence(
                verified=True,
                method="batch_download_loop",
                verification_status="verified",
                details={"downloaded_count": 2},
            ),
        )

        task = self.orchestrator.run_command(
            "loop download python pdf, react docs",
        )
        self.assertEqual(task["status"], "completed")
        self.mock_adapter.execute_plan_step.assert_called_once()

    def test_parallel_wave_execution_runs_independent_commands(self):
        def fake_exec(step, task_id, authorization, timeout_seconds=10.0):
            return ExecutionResult(
                action_id=f"act_{step.step_id}",
                task_id=task_id,
                status="completed",
                verification_status="verified",
                started_at="2026-11-30T20:00:00Z",
                completed_at="2026-11-30T20:00:01Z",
                duration_ms=5,
                verification=VerificationEvidence(
                    verified=True,
                    method=step.action,
                    verification_status="verified",
                    details={"target": step.target},
                ),
            )

        self.mock_adapter.execute_plan_step.side_effect = fake_exec
        task = self.orchestrator.run_command(
            "open notepad and open calculator and play believer on youtube"
        )
        self.assertEqual(task["status"], "completed")
        self.assertEqual(self.mock_adapter.execute_plan_step.call_count, 3)

    def test_batch_concurrent_commands(self):
        def fake_exec(step, task_id, authorization, timeout_seconds=10.0):
            return ExecutionResult(
                action_id=f"act_{step.step_id}",
                task_id=task_id,
                status="completed",
                verification_status="verified",
                started_at="2026-11-30T20:00:00Z",
                completed_at="2026-11-30T20:00:01Z",
                duration_ms=5,
                verification=VerificationEvidence(
                    verified=True,
                    method=step.action,
                    verification_status="verified",
                    details={"target": step.target},
                ),
            )

        self.mock_adapter.execute_plan_step.side_effect = fake_exec
        results = self.orchestrator.run_batch_commands(
            ["open notepad", "open calculator"]
        )
        self.assertEqual(len(results), 2)
        self.assertTrue(all(r["status"] == "completed" for r in results))

    def test_timer_metadata_stored_on_task_in_execute_task(self):
        self.mock_adapter.execute_plan_step.return_value = ExecutionResult(
            action_id="act_timer_1",
            task_id="task_timer_1",
            status="completed",
            verification_status="verified",
            started_at="2026-12-05T10:00:00Z",
            completed_at="2026-12-05T10:00:01Z",
            duration_ms=15,
            verification=VerificationEvidence(
                verified=True,
                method="web_search_invocation",
                verification_status="verified",
                details={
                    "timer_id": "tmr_yt_1",
                    "duration_seconds": 30,
                    "expires_at_epoch": 1700000030.0,
                    "auto_stop_scheduled": True,
                },
            ),
        )

        task = self.orchestrator.run_command("play lofi on youtube for 30 seconds")
        self.assertEqual(task["status"], "completed")
        self.assertIn("timer", task)
        self.assertEqual(
            task["timer"],
            {
                "timer_id": "tmr_yt_1",
                "duration_seconds": 30,
                "expires_at_epoch": 1700000030.0,
                "status": "scheduled",
            },
        )

    def test_cancel_task_stops_duration_timer_and_handles_missing_executor(self):
        created = self.orchestrator.create_task(
            title="Timed Notepad",
            command="Open Notepad",
            auto_execute=False,
        )
        task_id = created["task_id"]
        created["timer"] = {
            "timer_id": task_id,
            "duration_seconds": 45,
            "expires_at_epoch": 1700000045.0,
            "status": "scheduled",
        }

        cancelled = self.orchestrator.cancel_task(task_id)
        self.assertEqual(cancelled["status"], "cancelled")
        self.assertEqual(cancelled["timer"]["status"], "cancelled")
        self.mock_adapter.executor.cancel_duration_timer.assert_called_once_with(task_id)

        # Also verify getattr guard when adapter has no executor attribute
        class BareAdapter:
            def cancel_action(self, action_id):
                return True

        self.orchestrator.adapter = BareAdapter()
        created2 = self.orchestrator.create_task(
            title="No Executor Adapter",
            command="Open Notepad",
            auto_execute=False,
        )
        cancelled2 = self.orchestrator.cancel_task(created2["task_id"])
        self.assertEqual(cancelled2["status"], "cancelled")


if __name__ == "__main__":
    unittest.main()
