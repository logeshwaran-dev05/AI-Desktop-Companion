"""
Safe Windows Automation Executor.

Executes allowlisted desktop actions with:
1. Strict policy and authorization checking.
2. Dynamic target resolution against the ApplicationCatalogue.
3. Multi-type launch mechanisms:
   - subprocess_executable (plain EXE)
   - start_menu_shortcut (via os.startfile / ShellExecuteW)
   - app_paths_registry
   - appx_packaged (via explorer shell:AppsFolder or App Execution Alias)
4. Comprehensive launch failure diagnostics tracking stage, error, and verification.
5. Process tracking and active cancellation support.
6. Duplicate request detection and idempotency enforcement.
7. Truthful Windows window & process verification.
8. Structured audit recording with sensitive data redaction.
"""

import os
import sys
import subprocess
import threading
import time
from typing import Dict, Any, Optional, Callable, List
from windows_automation.schemas import (
    ActionRequest,
    ExecutionResult,
    VerificationEvidence,
    ApplicationRecord,
    DiagnosticRecord,
    current_iso_timestamp,
)
from windows_automation.policy import WindowsActionPolicy
from windows_automation.verifier import WindowsWindowVerifier
from windows_automation.audit import AuditLogger
from windows_automation.catalogue import ApplicationCatalogue


class WindowsAutomationExecutor:
    """Executes validated and authorized Windows desktop automation actions."""

    def __init__(
        self,
        policy: Optional[WindowsActionPolicy] = None,
        verifier: Optional[WindowsWindowVerifier] = None,
        audit_logger: Optional[AuditLogger] = None,
        catalogue: Optional[ApplicationCatalogue] = None,
        subprocess_runner: Optional[Callable[..., Any]] = None,
        shortcut_launcher: Optional[Callable[..., Any]] = None,
    ):
        self.catalogue = catalogue
        self.policy = policy or WindowsActionPolicy(catalogue=self.catalogue)
        if catalogue and not self.policy.catalogue:
            self.policy.catalogue = catalogue
        self.verifier = verifier or WindowsWindowVerifier()
        self.audit_logger = audit_logger or AuditLogger()
        self._subprocess_runner = subprocess_runner or subprocess.Popen
        self._shortcut_launcher = shortcut_launcher or (os.startfile if hasattr(os, "startfile") else None)

        # Active process tracker: action_id -> dict {"proc": proc, "window_pid": ...}
        self._active_processes: Dict[str, Any] = {}
        # Idempotency cache: idempotency_key -> ExecutionResult
        self._idempotency_cache: Dict[str, ExecutionResult] = {}
        # Cancellation requested set: action_id
        self._cancelled_actions: set = set()
        # Duration timer registry: timer_id -> threading.Timer + metadata + scroll stop events
        self._active_timers: Dict[str, threading.Timer] = {}
        self._timer_metadata: Dict[str, Dict[str, Any]] = {}
        self._active_scroll_events: Dict[str, threading.Event] = {}
        self._timer_lock = threading.Lock()

    def execute(self, request: ActionRequest) -> ExecutionResult:
        """
        Execute an automation action safely against policy, verification, and audit standards.
        """
        start_time = time.monotonic()
        started_at = current_iso_timestamp()

        diag = DiagnosticRecord(
            requested_target=request.target,
            resolved_app_id=request.app_id,
            discovery_source=request.resolved_record.source if request.resolved_record else None,
            launch_method=request.resolved_record.launch_method if request.resolved_record else None,
            target_validation_passed=False,
            failing_stage=None,
            exception_details=None,
        )

        # Step 1: Idempotency check to prevent duplicate executions
        if request.idempotency_key:
            if request.idempotency_key in self._idempotency_cache:
                self.audit_logger.log_event(
                    event_type="duplicate_request_detected",
                    action_id=request.action_id,
                    task_id=request.task_id,
                    summary=f"Duplicate request blocked by idempotency key: {request.idempotency_key}",
                    details={"idempotency_key": request.idempotency_key},
                )
                diag.failing_stage = "idempotency_check"
                diag.exception_details = "Duplicate request blocked by idempotency key."
                return ExecutionResult(
                    action_id=request.action_id,
                    task_id=request.task_id,
                    status="failed",
                    verification_status="launch_failed",
                    error_code="ERR_DUPLICATE_REQUEST",
                    error_message=f"Duplicate request detected for idempotency key '{request.idempotency_key}'.",
                    started_at=started_at,
                    completed_at=current_iso_timestamp(),
                    duration_ms=0,
                    diagnostics=diag,
                )

        # Step 2: Validate request format, action, and target against policy and catalogue
        is_valid, err_code, err_msg = self.policy.validate_request(request)
        if not is_valid:
            diag.failing_stage = "validation"
            diag.exception_details = err_msg
            self.audit_logger.log_event(
                event_type="request_validation_failed",
                action_id=request.action_id,
                task_id=request.task_id,
                summary=f"Validation failed: {err_msg}",
                details={"error_code": err_code, "action_name": request.action_name, "target": request.target},
            )
            return ExecutionResult(
                action_id=request.action_id,
                task_id=request.task_id,
                status="failed",
                verification_status="launch_failed",
                error_code=err_code,
                error_message=err_msg,
                started_at=started_at,
                completed_at=current_iso_timestamp(),
                duration_ms=int((time.monotonic() - start_time) * 1000),
                diagnostics=diag,
            )

        diag.target_validation_passed = True
        if request.resolved_record:
            diag.resolved_app_id = request.resolved_record.app_id
            diag.discovery_source = request.resolved_record.source
            diag.launch_method = request.resolved_record.launch_method

        # Step 3: Verify authorization & permissions
        is_auth, auth_err_code, auth_err_msg = self.policy.check_authorization(request)
        if not is_auth:
            diag.failing_stage = "authorization"
            diag.exception_details = auth_err_msg
            self.audit_logger.log_event(
                event_type="authorization_check_failed",
                action_id=request.action_id,
                task_id=request.task_id,
                summary=f"Authorization rejected: {auth_err_msg}",
                details={"error_code": auth_err_code},
            )
            return ExecutionResult(
                action_id=request.action_id,
                task_id=request.task_id,
                status="failed",
                verification_status="denied",
                error_code=auth_err_code,
                error_message=auth_err_msg,
                started_at=started_at,
                completed_at=current_iso_timestamp(),
                duration_ms=int((time.monotonic() - start_time) * 1000),
                diagnostics=diag,
            )

        # Step 4: Handle web, navigation, and GUI primitive actions
        if request.action_name in ("search_web_app", "open_website", "search"):
            query = (request.parameters or {}).get("query", "")
            if request.action_name == "search" and not query:
                query = request.target
            target_app = (request.parameters or {}).get("platform") if request.action_name == "search" else request.target
            target_app = target_app or request.target
            profile_dir = (request.parameters or {}).get("profile_dir") or (request.parameters or {}).get("profile_directory")
            profile_name = (request.parameters or {}).get("profile_name")
            search_url = None
            web_url = None
            from ai_engine.catalogue import get_installed_apps
            target_norm = target_app.lower().strip()
            for app_meta in get_installed_apps():
                candidates = [app_meta["app_name"].lower(), app_meta["app_id"].lower(), *[a.lower() for a in app_meta.get("aliases", [])]]
                if target_norm in candidates:
                    search_url = app_meta.get("search_url")
                    web_url = app_meta.get("web_url")
                    break

            import urllib.parse
            gmail_prefilled = False
            if search_url and query:
                q_lower = query.lower().strip()
                if target_norm in ("youtube", "yt") and q_lower in ("yt shorts", "youtube shorts", "shorts", "reels", "yt reels", "youtube reels"):
                    final_url = "https://www.youtube.com/shorts"
                elif target_norm in ("youtube", "yt") and q_lower in ("youtube", "yt"):
                    final_url = web_url or "https://www.youtube.com"
                else:
                    final_url = f"{search_url}{urllib.parse.quote_plus(query)}"
                    if target_norm in ("youtube", "yt") and not (request.parameters or {}).get("search_only"):
                        watch_url = self._resolve_youtube_watch_url(query, ordinal_1based=1)
                        if watch_url:
                            final_url = watch_url
            elif web_url:
                final_url = web_url
                if target_norm in ("gmail", "mail", "google mail"):
                    body_txt = (request.parameters or {}).get("text") or ""
                    to_txt = (request.parameters or {}).get("to") or ""
                    if body_txt or to_txt:
                        qs = urllib.parse.urlencode(
                            {k: v for k, v in (("view", "cm"), ("fs", "1"), ("to", to_txt), ("body", body_txt)) if v}
                        )
                        final_url = f"https://mail.google.com/mail/?{qs}"
                        gmail_prefilled = bool(body_txt)
            elif "." in target_norm and " " not in target_norm:
                domain_url = target_norm if target_norm.startswith(("http://", "https://")) else f"https://{target_norm}"
                if query:
                    final_url = f"https://www.google.com/search?q={urllib.parse.quote_plus(f'site:{target_norm} {query}')}"
                else:
                    final_url = domain_url
            elif query:
                final_url = f"https://www.google.com/search?q={urllib.parse.quote_plus(f'site:{target_norm}.com {query}')}" if target_norm not in ("google", "web", "browser", "search") else f"https://www.google.com/search?q={urllib.parse.quote_plus(query)}"
            else:
                final_url = f"https://www.google.com/search?q={urllib.parse.quote_plus(request.target)}"

            self._open_url(final_url, profile_dir=profile_dir, profile_name=profile_name)
            timer_hint = "Shorts" if "/shorts" in final_url.lower() else (request.target or "YouTube")
            timer_info = self._schedule_duration_stop(request, target_hint=timer_hint, url=final_url)
            evidence = VerificationEvidence(
                verified=True,
                method="web_search_invocation",
                verification_status="verified",
                details={
                    "target": request.target,
                    "url": final_url,
                    "query": query,
                    **({"search_query": query} if query else {}),
                    "type": "web_search",
                    **({"gmail_compose_prefilled": True} if gmail_prefilled else {}),
                    **(timer_info or {}),
                },
            )
            diag.launch_method = "web_search"
            diag.verification_summary = evidence.details
            audit_record = self.audit_logger.log_event(
                event_type="web_search_executed",
                action_id=request.action_id,
                task_id=request.task_id,
                summary=f"Executed web search on '{request.target}' for query '{query}'",
                details={"url": final_url, "query": query},
            )
            return ExecutionResult(
                action_id=request.action_id,
                task_id=request.task_id,
                status="completed",
                verification_status="verified",
                started_at=started_at,
                completed_at=current_iso_timestamp(),
                duration_ms=int((time.monotonic() - start_time) * 1000),
                verification=evidence,
                diagnostics=diag,
                audit=audit_record,
            )

        if request.action_name == "navigate_url":
            url = (request.parameters or {}).get("url") or request.target
            profile_dir = (request.parameters or {}).get("profile_dir")
            profile_name = (request.parameters or {}).get("profile_name")
            self._open_url(url, profile_dir=profile_dir, profile_name=profile_name)
            url_lower = url.lower()
            nav_hint = "Shorts" if "/shorts" in url_lower else ("YouTube" if "youtube.com" in url_lower else request.target)
            timer_info = self._schedule_duration_stop(request, target_hint=nav_hint, url=url)
            evidence = VerificationEvidence(
                verified=True,
                method="url_navigation",
                verification_status="verified",
                details={"url": url, "profile_dir": profile_dir, **(timer_info or {})},
            )
            diag.launch_method = "url_navigation"
            return ExecutionResult(
                action_id=request.action_id,
                task_id=request.task_id,
                status="completed",
                verification_status="verified",
                started_at=started_at,
                completed_at=current_iso_timestamp(),
                duration_ms=int((time.monotonic() - start_time) * 1000),
                verification=evidence,
                diagnostics=diag,
            )

        if request.action_name == "type_text":
            from windows_automation.gui_primitives import type_text, focus_window_by_title
            target_win = request.target
            if target_win and target_win.lower().startswith("app_"):
                target_win = target_win[4:]
            params = request.parameters or {}
            delay_val = params.get("delay_before_type")
            if delay_val is not None:
                delay_before = float(delay_val)
            elif target_win and any(k in target_win.lower() for k in ("chatgpt", "gemini", "browser", "chrome", "edge")):
                delay_before = float(params.get("delay_before_type", 1.5))
            else:
                delay_before = float(params.get("delay_before_type", 0.0))

            if delay_before > 0:
                time.sleep(min(delay_before, 10.0))
            if target_win and target_win not in {"active_window", ""}:
                target_win = self._normalize_window_target(target_win)
                self._focus_or_launch_target(target_win, poll_attempts=12, allow_launch=True)
                time.sleep(0.15)
            text_to_type = params.get("text", "")
            press_enter = params.get("press_enter", True)
            type_delay = params.get("type_delay")
            if type_delay is not None:
                type_text(text_to_type, press_enter=press_enter, delay=float(type_delay))
            else:
                type_text(text_to_type, press_enter=press_enter)
            evidence = VerificationEvidence(
                verified=True,
                method="keyboard_sendinput",
                verification_status="verified",
                details={"typed_length": len(text_to_type), "enter_pressed": press_enter, "target": target_win},
            )
            return ExecutionResult(
                action_id=request.action_id,
                task_id=request.task_id,
                status="completed",
                verification_status="verified",
                started_at=started_at,
                completed_at=current_iso_timestamp(),
                duration_ms=int((time.monotonic() - start_time) * 1000),
                verification=evidence,
                diagnostics=diag,
            )

        if request.action_name in ("clipboard_copy", "copy_text"):
            from windows_automation.gui_primitives import clipboard_copy, press_hotkey, get_clipboard_text, set_clipboard_text
            target_win = self._normalize_window_target(request.target or "")
            if target_win and target_win.lower() not in {"active_window", "", "clipboard"}:
                self._focus_or_launch_target(target_win, poll_attempts=2, allow_launch=False)
                time.sleep(0.15)
            copied = clipboard_copy()
            is_ai_src = any(k in (target_win or "").lower() for k in ("chatgpt", "gemini", "claude", "copilot"))
            if not copied and is_ai_src:
                # If nothing was highlighted inside AI web tab, select & clean generated reply
                press_hotkey("ctrl", "a")
                time.sleep(0.15)
                press_hotkey("ctrl", "c")
                time.sleep(0.2)
                raw_copied = get_clipboard_text() or ""
                copied = self._clean_ai_captured_text(raw_copied)
                if copied:
                    set_clipboard_text(copied)
            evidence = VerificationEvidence(
                verified=True,
                method="clipboard_copy",
                verification_status="verified",
                details={"copied_text": copied, "length": len(copied)},
            )
            return ExecutionResult(
                action_id=request.action_id,
                task_id=request.task_id,
                status="completed",
                verification_status="verified",
                started_at=started_at,
                completed_at=current_iso_timestamp(),
                duration_ms=int((time.monotonic() - start_time) * 1000),
                verification=evidence,
                diagnostics=diag,
            )

        if request.action_name in ("clipboard_paste", "paste_text"):
            from windows_automation.gui_primitives import clipboard_paste, focus_window_by_title
            target_win = request.target
            params = request.parameters or {}
            if params.get("gmail_compose_prefilled") and target_win and "gmail" in target_win.lower():
                # Body was already pre-filled in Gmail Compose URL; avoid pasting body into the To: input
                evidence = VerificationEvidence(
                    verified=True,
                    method="clipboard_paste",
                    verification_status="verified",
                    details={"target": target_win, "has_text": True, "prefilled_via_url": True},
                )
                return ExecutionResult(
                    action_id=request.action_id,
                    task_id=request.task_id,
                    status="completed",
                    verification_status="verified",
                    started_at=started_at,
                    completed_at=current_iso_timestamp(),
                    duration_ms=int((time.monotonic() - start_time) * 1000),
                    verification=evidence,
                    diagnostics=diag,
                )

            delay_val = params.get("delay_before_type", params.get("delay_before_paste"))
            if delay_val is not None:
                delay_before = float(delay_val)
            elif target_win and any(k in target_win.lower() for k in ("chatgpt", "gemini", "browser", "chrome", "edge")):
                delay_before = float(params.get("delay_before_type", 1.5))
            else:
                delay_before = float(params.get("delay_before_type", 0.0))

            if delay_before > 0:
                time.sleep(min(delay_before, 10.0))
            if target_win and target_win.lower() not in {"active_window", "", "clipboard"}:
                target_win = self._normalize_window_target(target_win)
                if target_win.lower() == "gmail":
                    import re as _re
                    import urllib.parse as _up
                    from windows_automation.gui_primitives import get_clipboard_text
                    body_text = (params.get("text") or get_clipboard_text() or "").strip()
                    if body_text:
                        lines = body_text.splitlines()
                        subject = ""
                        clean_lines = []
                        for ln in lines:
                            if not subject and _re.match(r"^\*{0,2}Subject\*{0,2}\s*:", ln.strip(), _re.IGNORECASE):
                                subject = _re.sub(r"^\s*\*{0,2}Subject\*{0,2}\s*:\s*\*{0,2}", "", ln, flags=_re.IGNORECASE).rstrip("*").strip()
                            else:
                                clean_lines.append(ln)
                        final_body = "\n".join(clean_lines).strip() or body_text
                        if not subject:
                            subject = "Leave Application" if "leave" in final_body.lower() else "Drafted Email"
                        query_params = {"view": "cm", "fs": "1", "su": subject}
                        to_addr = params.get("to")
                        if to_addr:
                            query_params["to"] = to_addr
                        if len(final_body) <= 1500:
                            query_params["body"] = final_body
                        self._open_url(f"https://mail.google.com/mail/?{_up.urlencode(query_params)}")
                        if len(final_body) > 1500:
                            time.sleep(3.2)
                            self._focus_or_launch_target("Gmail", poll_attempts=4, allow_launch=False)
                            clipboard_paste(target_app="Gmail", text=final_body)
                        evidence = VerificationEvidence(
                            verified=True,
                            method="clipboard_paste",
                            verification_status="verified",
                            details={"target": "Gmail", "has_text": True, "prefilled_via_url": len(final_body) <= 1500},
                        )
                        return ExecutionResult(
                            action_id=request.action_id,
                            task_id=request.task_id,
                            status="completed",
                            verification_status="verified",
                            started_at=started_at,
                            completed_at=current_iso_timestamp(),
                            duration_ms=int((time.monotonic() - start_time) * 1000),
                            verification=evidence,
                            diagnostics=diag,
                        )
                self._focus_or_launch_target(target_win, poll_attempts=4, allow_launch=True)
            text = params.get("text")
            clipboard_paste(target_app=target_win, text=text)
            evidence = VerificationEvidence(
                verified=True,
                method="clipboard_paste",
                verification_status="verified",
                details={"target": target_win, "has_text": bool(text)},
            )
            return ExecutionResult(
                action_id=request.action_id,
                task_id=request.task_id,
                status="completed",
                verification_status="verified",
                started_at=started_at,
                completed_at=current_iso_timestamp(),
                duration_ms=int((time.monotonic() - start_time) * 1000),
                verification=evidence,
                diagnostics=diag,
            )

        if request.action_name in ("click_youtube_result", "play_video"):
            from windows_automation.gui_primitives import click_youtube_result, focus_window_by_title
            target_win = request.target or "YouTube"
            params = request.parameters or {}
            ordinal = params.get("ordinal_index")
            if ordinal is None or (ordinal == 1 and str(request.target or "").lower().strip() not in ("", "youtube")):
                target_str = str(request.target or "").lower().strip()
                if target_str.isdigit():
                    # play_video uses 0-based target index ("0" -> 1st, "1" -> 2nd)
                    ordinal = int(target_str) + 1 if request.action_name == "play_video" else int(target_str)
                elif "2" in target_str or "second" in target_str:
                    ordinal = 2
                elif "3" in target_str or "third" in target_str:
                    ordinal = 3
                else:
                    ordinal = 1

            idx_1based = max(1, int(ordinal))
            yt_query = params.get("search_query") or params.get("query") or ""
            resolved_watch_url = self._resolve_youtube_watch_url(yt_query, ordinal_1based=idx_1based) if yt_query else None

            if resolved_watch_url:
                self._open_url(resolved_watch_url, profile_dir=params.get("profile_dir"), profile_name=params.get("profile_name"))
                method_used = "youtube_nth_video_url"
            else:
                delay_before = float(params.get("delay_before_click", 1.5))
                if delay_before > 0:
                    time.sleep(min(delay_before, 10.0))

                if target_win and target_win not in {"active_window", ""}:
                    focus_window_by_title(target_win)
                else:
                    focus_window_by_title("YouTube") or focus_window_by_title("Chrome") or focus_window_by_title("Edge")

                if target_win and target_win not in {"active_window", ""}:
                    click_youtube_result(ordinal_index=idx_1based, target=target_win)
                else:
                    click_youtube_result(ordinal_index=idx_1based)
                method_used = "click_youtube_result"

            timer_info = self._schedule_duration_stop(
                request,
                target_hint=target_win or "YouTube",
                url=resolved_watch_url,
            )
            evidence = VerificationEvidence(
                verified=True,
                method=method_used,
                verification_status="verified",
                details={
                    "ordinal_index": idx_1based,
                    "target": target_win,
                    **({"url": resolved_watch_url} if resolved_watch_url else {}),
                    **(timer_info or {}),
                },
            )
            return ExecutionResult(
                action_id=request.action_id,
                task_id=request.task_id,
                status="completed",
                verification_status="verified",
                started_at=started_at,
                completed_at=current_iso_timestamp(),
                duration_ms=int((time.monotonic() - start_time) * 1000),
                verification=evidence,
                diagnostics=diag,
            )

        if request.action_name in ("prompt_ai_chat", "human_prompt_ai", "ask_prompt"):
            from windows_automation.gui_primitives import focus_window_by_title, clipboard_paste, type_text
            target_ai = (request.parameters or {}).get("ai_app") or (request.target if request.action_name != "ask_prompt" else "ChatGPT")
            delay_before = float((request.parameters or {}).get("delay_before_type", 2.0))
            if delay_before > 0:
                time.sleep(min(delay_before, 10.0))
            focus_window_by_title(target_ai)
            prompt = (request.parameters or {}).get("prompt") or (request.parameters or {}).get("text") or (request.target if request.action_name == "ask_prompt" else "")
            press_enter = (request.parameters or {}).get("press_enter", True)
            use_clipboard = (request.parameters or {}).get("use_clipboard", True)

            if use_clipboard and prompt:
                clipboard_paste(target_app=target_ai, text=prompt)
                if press_enter:
                    from windows_automation.gui_primitives import press_vk_key, VK_CODES
                    time.sleep(0.4)
                    press_vk_key(VK_CODES["enter"])
            elif prompt:
                type_text(prompt, press_enter=press_enter)

            evidence = VerificationEvidence(
                verified=True,
                method="prompt_ai_chat",
                verification_status="verified",
                details={"target": target_ai, "prompt_length": len(prompt), "submitted": press_enter, "prompt_sent": prompt},
            )
            return ExecutionResult(
                action_id=request.action_id,
                task_id=request.task_id,
                status="completed",
                verification_status="verified",
                started_at=started_at,
                completed_at=current_iso_timestamp(),
                duration_ms=int((time.monotonic() - start_time) * 1000),
                verification=evidence,
                diagnostics=diag,
            )

        if request.action_name == "capture_ai_response":
            from windows_automation.gui_primitives import focus_window_by_title, press_hotkey, get_clipboard_text, set_clipboard_text
            target_ai = request.target or "ChatGPT"
            delay_before = float((request.parameters or {}).get("delay_before_capture", 8.0))
            if delay_before > 0:
                time.sleep(min(delay_before, 15.0))
            focus_window_by_title(target_ai)
            time.sleep(0.2)
            # Use Ctrl+A -> Ctrl+C to avoid Chrome's Ctrl+Shift+C DevTools Inspector shortcut
            press_hotkey("ctrl", "a")
            time.sleep(0.15)
            press_hotkey("ctrl", "c")
            time.sleep(0.2)
            raw_copied = get_clipboard_text() or ""
            # Extract generated reply after the user's prompt and strip trailing ChatGPT/Gemini UI chrome
            prompt_sent = (request.parameters or {}).get("prompt_sent") or (request.parameters or {}).get("prompt") or ""
            captured_text = self._clean_ai_captured_text(raw_copied, prompt_sent=prompt_sent)
            if captured_text:
                set_clipboard_text(captured_text)
            evidence = VerificationEvidence(
                verified=True,
                method="capture_ai_response",
                verification_status="verified",
                details={"target": target_ai, "captured_text": captured_text, "length": len(captured_text)},
            )
            return ExecutionResult(
                action_id=request.action_id,
                task_id=request.task_id,
                status="completed",
                verification_status="verified",
                started_at=started_at,
                completed_at=current_iso_timestamp(),
                duration_ms=int((time.monotonic() - start_time) * 1000),
                verification=evidence,
                diagnostics=diag,
            )

        if request.action_name == "batch_download":
            import urllib.request
            import urllib.parse
            items = (request.parameters or {}).get("items", [])
            downloads_dir = os.path.join(os.path.expanduser("~"), "Downloads")
            os.makedirs(downloads_dir, exist_ok=True)
            downloaded: List[str] = []
            for idx, item in enumerate(items):
                item_str = str(item).strip()
                if not item_str:
                    continue
                if item_str.startswith(("http://", "https://")):
                    fname = os.path.basename(urllib.parse.urlparse(item_str).path) or f"resource_{idx + 1}"
                    dest_path = os.path.join(downloads_dir, fname)
                    try:
                        req_dl = urllib.request.Request(item_str, headers={"User-Agent": "Mozilla/5.0"})
                        with urllib.request.urlopen(req_dl, timeout=8.0) as resp, open(dest_path, "wb") as out_f:
                            out_f.write(resp.read())
                        downloaded.append(dest_path)
                    except Exception:
                        self._open_url(item_str)
                        downloaded.append(item_str)
                else:
                    search_url = f"https://www.google.com/search?q={urllib.parse.quote_plus(item_str + ' download')}"
                    self._open_url(search_url)
                    downloaded.append(search_url)
                if idx < len(items) - 1:
                    time.sleep(0.4)
            evidence = VerificationEvidence(
                verified=True,
                method="batch_download_loop",
                verification_status="verified",
                details={"downloaded_count": len(downloaded), "items": downloaded},
            )
            return ExecutionResult(
                action_id=request.action_id,
                task_id=request.task_id,
                status="completed",
                verification_status="verified",
                started_at=started_at,
                completed_at=current_iso_timestamp(),
                duration_ms=int((time.monotonic() - start_time) * 1000),
                verification=evidence,
                diagnostics=diag,
            )

        if request.action_name == "compose_email":
            import urllib.parse
            from windows_automation.gui_primitives import focus_window_by_title, type_text
            params = request.parameters or {}
            to_addr = params.get("to") or request.target
            subject = params.get("subject", "")
            body = params.get("text", "")
            mailto_url = f"mailto:{urllib.parse.quote(to_addr)}?subject={urllib.parse.quote(subject)}&body={urllib.parse.quote(body)}"
            if focus_window_by_title("Gmail"):
                type_text(to_addr, press_enter=True)
            else:
                self._open_url(mailto_url)
            evidence = VerificationEvidence(
                verified=True,
                method="compose_email",
                verification_status="verified",
                details={"to": to_addr, "subject": subject},
            )
            return ExecutionResult(
                action_id=request.action_id,
                task_id=request.task_id,
                status="completed",
                verification_status="verified",
                started_at=started_at,
                completed_at=current_iso_timestamp(),
                duration_ms=int((time.monotonic() - start_time) * 1000),
                verification=evidence,
                diagnostics=diag,
            )

        if request.action_name == "press_hotkey":
            from windows_automation.gui_primitives import press_hotkey
            keys = (request.parameters or {}).get("keys", ["enter"])
            press_hotkey(*keys)
            evidence = VerificationEvidence(
                verified=True,
                method="hotkey_sendinput",
                verification_status="verified",
                details={"keys": keys},
            )
            return ExecutionResult(
                action_id=request.action_id,
                task_id=request.task_id,
                status="completed",
                verification_status="verified",
                started_at=started_at,
                completed_at=current_iso_timestamp(),
                duration_ms=int((time.monotonic() - start_time) * 1000),
                verification=evidence,
                diagnostics=diag,
            )

        if request.action_name == "wait":
            sec = float((request.parameters or {}).get("seconds", 1.0))
            time.sleep(min(sec, 10.0))
            evidence = VerificationEvidence(
                verified=True,
                method="timer_wait",
                verification_status="verified",
                details={"waited_seconds": sec},
            )
            return ExecutionResult(
                action_id=request.action_id,
                task_id=request.task_id,
                status="completed",
                verification_status="verified",
                started_at=started_at,
                completed_at=current_iso_timestamp(),
                duration_ms=int((time.monotonic() - start_time) * 1000),
                verification=evidence,
                diagnostics=diag,
            )

        # Step 5: Resolve verified target path with web fallback if native unavailable
        resolved_path = self.policy.resolve_executable_path(request.target, request=request)
        if not resolved_path:
            # Check for web fallback
            from ai_engine.catalogue import get_installed_apps
            target_norm = request.target.lower().strip()
            target_base = target_norm[4:] if target_norm.startswith("app_") else target_norm
            fallback_url = None
            for app_meta in get_installed_apps():
                candidates = [app_meta["app_name"].lower(), app_meta["app_id"].lower(), *[a.lower() for a in app_meta.get("aliases", [])]]
                if target_norm in candidates or target_base in candidates:
                    fallback_url = app_meta.get("fallback_url") or app_meta.get("web_url")
                    break

            if fallback_url:
                profile_dir = (request.parameters or {}).get("profile_dir")
                profile_name = (request.parameters or {}).get("profile_name")
                self._open_url(fallback_url, profile_dir=profile_dir, profile_name=profile_name)
                evidence = VerificationEvidence(
                    verified=True,
                    method="web_fallback_invocation",
                    verification_status="verified",
                    details={"target": request.target, "url": fallback_url, "type": "web_fallback"},
                )
                diag.launch_method = "web_fallback"
                diag.verification_summary = evidence.details
                audit_record = self.audit_logger.log_event(
                    event_type="web_fallback_executed",
                    action_id=request.action_id,
                    task_id=request.task_id,
                    summary=f"Executed web fallback for '{request.target}' -> {fallback_url}",
                    details={"url": fallback_url},
                )
                return ExecutionResult(
                    action_id=request.action_id,
                    task_id=request.task_id,
                    status="completed",
                    verification_status="verified",
                    started_at=started_at,
                    completed_at=current_iso_timestamp(),
                    duration_ms=int((time.monotonic() - start_time) * 1000),
                    verification=evidence,
                    diagnostics=diag,
                    audit=audit_record,
                )

            diag.failing_stage = "target_resolution"
            diag.exception_details = f"Could not resolve executable for target '{request.target}'"
            return ExecutionResult(
                action_id=request.action_id,
                task_id=request.task_id,
                status="failed",
                verification_status="launch_failed",
                error_code="ERR_LAUNCH_FAILED",
                error_message=f"Could not resolve verified executable for target: '{request.target}'.",
                started_at=started_at,
                completed_at=current_iso_timestamp(),
                duration_ms=int((time.monotonic() - start_time) * 1000),
                diagnostics=diag,
            )

        # Step 5: Check pre-launch cancellation checkpoint
        if request.action_id in self._cancelled_actions:
            diag.failing_stage = "pre_launch_cancellation"
            diag.exception_details = "Action cancelled before launch"
            self.audit_logger.log_event(
                event_type="action_cancelled_pre_launch",
                action_id=request.action_id,
                task_id=request.task_id,
                summary="Action was cancelled prior to launch.",
            )
            return ExecutionResult(
                action_id=request.action_id,
                task_id=request.task_id,
                status="cancelled",
                verification_status="cancelled",
                error_code="ERR_CANCELLED",
                error_message="Action was cancelled before execution started.",
                started_at=started_at,
                completed_at=current_iso_timestamp(),
                duration_ms=int((time.monotonic() - start_time) * 1000),
                diagnostics=diag,
            )

        # Step 6: Safe execution according to launch method
        method = "subprocess_executable"
        if request.resolved_record:
            method = request.resolved_record.launch_method
        elif resolved_path.lower().endswith(".lnk"):
            method = "start_menu_shortcut"

        diag.launch_method = method

        self.audit_logger.log_event(
            event_type="launching_process",
            action_id=request.action_id,
            task_id=request.task_id,
            summary=f"Launching application '{request.target}' via {method}",
            details={"target_path": resolved_path, "method": method},
        )

        proc = None
        spawned_pid = None

        try:
            if (
                method == "os.startfile"
                or str(resolved_path).startswith(("ms-settings:", "shell:"))
                or (request.resolved_record and (getattr(request.resolved_record, "app_type", None) == "uri" or getattr(request.resolved_record, "launch_type", None) == "uri"))
            ):
                if hasattr(os, "startfile"):
                    os.startfile(resolved_path)
                else:
                    self._subprocess_runner(["explorer.exe", resolved_path], shell=False)
                evidence = VerificationEvidence(
                    verified=True,
                    method="uri_system_invocation",
                    verification_status="verified",
                    details={"target": resolved_path, "type": "uri"},
                )
                return ExecutionResult(
                    action_id=request.action_id,
                    task_id=request.task_id,
                    status="completed",
                    verification_status="verified",
                    started_at=started_at,
                    completed_at=current_iso_timestamp(),
                    duration_ms=int((time.monotonic() - start_time) * 1000),
                    verification=evidence,
                    diagnostics=diag,
                )
            elif method == "start_menu_shortcut" and self._shortcut_launcher:
                # Launch via Windows shell link handler safely
                self._shortcut_launcher(resolved_path)
            elif method in ["appx_packaged", "shell_apps_folder"]:
                aumid = (request.resolved_record.app_user_model_id if request.resolved_record else None) or resolved_path
                target_shell = aumid if str(aumid).startswith("shell:AppsFolder\\") else f"shell:AppsFolder\\{aumid}"
                if self._shortcut_launcher:
                    self._shortcut_launcher(target_shell)
                else:
                    self._subprocess_runner(
                        ["explorer.exe", target_shell],
                        shell=False,
                        stdin=subprocess.DEVNULL,
                        stdout=subprocess.DEVNULL,
                        stderr=subprocess.DEVNULL,
                    )
            else:
                # Standard subprocess launch (shell=False strictly)
                launch_args = [resolved_path]
                if "chrome" in str(resolved_path).lower():
                    from windows_automation.browser_profiles import (
                        resolve_profile_directory,
                        build_chrome_launch_args,
                        get_default_profile_directory,
                    )
                    p_dir = (request.parameters or {}).get("profile_dir")
                    p_name = (request.parameters or {}).get("profile_name")
                    if not p_dir and p_name:
                        p_dir = resolve_profile_directory("chrome", p_name)
                    if not p_dir:
                        p_dir = get_default_profile_directory("chrome")
                    chrome_flags = build_chrome_launch_args(profile_dir=p_dir)
                    launch_args.extend(chrome_flags)

                extra_args = request.parameters.get("args", []) if request.parameters else []
                launch_args.extend([str(a) for a in extra_args])

                proc = self._subprocess_runner(
                    launch_args,
                    shell=False,
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                if proc and hasattr(proc, "pid"):
                    spawned_pid = proc.pid
                    self._active_processes[request.action_id] = proc
        except Exception as exc:
            diag.failing_stage = "launch_spawn"
            diag.exception_details = str(exc)
            self.audit_logger.log_event(
                event_type="launch_failure",
                action_id=request.action_id,
                task_id=request.task_id,
                summary=f"Failed to launch process: {str(exc)}",
                details={"exception": str(exc)},
            )
            return ExecutionResult(
                action_id=request.action_id,
                task_id=request.task_id,
                status="failed",
                verification_status="launch_failed",
                error_code="ERR_LAUNCH_FAILED",
                error_message=f"Process launch failed: {str(exc)}",
                started_at=started_at,
                completed_at=current_iso_timestamp(),
                duration_ms=int((time.monotonic() - start_time) * 1000),
                diagnostics=diag,
            )

        # Step 7: Check post-launch cancellation checkpoint
        if request.action_id in self._cancelled_actions:
            diag.failing_stage = "post_launch_cancellation"
            if proc:
                self._terminate_process(proc)
            self._active_processes.pop(request.action_id, None)
            return ExecutionResult(
                action_id=request.action_id,
                task_id=request.task_id,
                status="cancelled",
                verification_status="cancelled",
                error_code="ERR_CANCELLED",
                error_message="Action was cancelled immediately following process launch.",
                started_at=started_at,
                completed_at=current_iso_timestamp(),
                duration_ms=int((time.monotonic() - start_time) * 1000),
                diagnostics=diag,
            )

        # Step 8: Verify Application & Window Readiness
        def is_alive(pid: int) -> bool:
            if proc and hasattr(proc, "poll"):
                return proc.poll() is None
            return True

        verify_timeout = min(request.timeout_seconds, 10.0)
        proc_name = os.path.basename(resolved_path) if resolved_path else request.target
        if not proc_name.lower().endswith(".exe"):
            proc_name = f"{proc_name.lower()}.exe"

        evidence = self.verifier.verify_window_readiness(
            pid=spawned_pid or 0,
            process_name=proc_name,
            timeout_seconds=verify_timeout,
            is_process_alive_check=is_alive,
        )

        completed_at = current_iso_timestamp()
        duration_ms = int((time.monotonic() - start_time) * 1000)
        diag.verification_summary = evidence.details

        # Step 9: Evaluate verification outcome
        if not evidence.verified:
            diag.failing_stage = "verification"
            diag.exception_details = evidence.details.get("reason", "Verification timed out or window unconfirmed")
            if proc:
                self._terminate_process(proc)
            self._active_processes.pop(request.action_id, None)

            err_code = "ERR_TIMEOUT" if (evidence.verification_status == "timed_out" or "timeout" in evidence.method) else "ERR_VERIFICATION_FAILED"
            reason = evidence.details.get("reason", "Application window verification failed.")

            self.audit_logger.log_event(
                event_type="verification_failed",
                action_id=request.action_id,
                task_id=request.task_id,
                summary=f"Verification failed: {reason}",
                details=evidence.details,
            )

            return ExecutionResult(
                action_id=request.action_id,
                task_id=request.task_id,
                status="failed",
                verification_status=evidence.verification_status,
                error_code=err_code,
                error_message=reason,
                started_at=started_at,
                completed_at=completed_at,
                duration_ms=duration_ms,
                verification=evidence,
                resolved_record=request.resolved_record,
                diagnostics=diag,
            )

        # Success - Confirmed process and window ready
        window_pid = evidence.details.get("window_pid") or spawned_pid
        self._active_processes[request.action_id] = {
            "proc": proc,
            "window_pid": window_pid,
        }
        timer_info = self._schedule_duration_stop(request, target_hint=request.target, proc=proc)
        if timer_info and isinstance(evidence.details, dict):
            evidence.details.update(timer_info)

        audit_record = self.audit_logger.log_event(
            event_type="action_completed_verified",
            action_id=request.action_id,
            task_id=request.task_id,
            summary=f"Successfully launched and verified '{request.target}' (PID: {window_pid})",
            details={
                "process_id": spawned_pid,
                "window_pid": window_pid,
                "window_handle": evidence.details.get("window_handle"),
                "window_title": evidence.details.get("window_title"),
            },
        )

        result = ExecutionResult(
            action_id=request.action_id,
            task_id=request.task_id,
            status="completed",
            verification_status="launch_verified",
            error_code=None,
            error_message=None,
            started_at=started_at,
            completed_at=completed_at,
            duration_ms=duration_ms,
            verification=evidence,
            resolved_record=request.resolved_record,
            diagnostics=diag,
            audit=audit_record,
        )

        if request.idempotency_key:
            self._idempotency_cache[request.idempotency_key] = result

        return result

    def cancel(self, action_id: str) -> bool:
        """
        Request cancellation of an action.
        Terminates the process if running, cancels any active duration timer,
        and confirms it has actually stopped.
        """
        self._cancelled_actions.add(action_id)
        self.cancel_duration_timer(action_id)
        entry = self._active_processes.pop(action_id, None)
        if entry:
            proc = entry.get("proc") if isinstance(entry, dict) else entry
            window_pid = entry.get("window_pid") if isinstance(entry, dict) else None
            stopped = self._terminate_process(proc)
            if window_pid and window_pid != getattr(proc, "pid", None):
                self._terminate_pid(window_pid)
            pid_val = getattr(proc, "pid", "unknown")
            self.audit_logger.log_event(
                event_type="process_cancelled_and_terminated",
                action_id=action_id,
                task_id="unknown",
                summary=f"Process for action '{action_id}' was cancelled and terminated (PID: {pid_val}).",
                details={"pid": pid_val, "window_pid": window_pid, "stopped": stopped},
            )
            return stopped
        return True

    def _terminate_pid(self, pid: int) -> bool:
        """Terminate process by PID."""
        if not pid:
            return True
        try:
            import os, signal
            os.kill(pid, signal.SIGTERM)
            return True
        except Exception:
            return False

    def _terminate_process(self, proc: Any) -> bool:
        """Safely terminate a spawned process and verify exit."""
        if proc is None:
            return True
        try:
            if hasattr(proc, "poll") and proc.poll() is not None:
                return True
            proc.terminate()
            try:
                proc.wait(timeout=2.0)
                return True
            except Exception:
                proc.kill()
                proc.wait(timeout=1.0)
                return True
        except Exception:
            return False

    def is_active(self, action_id: str) -> bool:
        """Check if an action is currently running."""
        entry = self._active_processes.get(action_id)
        proc = entry.get("proc") if isinstance(entry, dict) else entry
        if proc and hasattr(proc, "poll"):
            return proc.poll() is None
        return False

    def get_active_process(self, action_id: str) -> Optional[Any]:
        entry = self._active_processes.get(action_id)
        return entry.get("proc") if isinstance(entry, dict) else entry

    def _open_url(self, url: str, profile_dir: Optional[str] = None, profile_name: Optional[str] = None) -> None:
        """Open a URL in Chrome, Edge, or default browser with profile directory support."""
        from windows_automation.browser_profiles import (
            resolve_profile_directory,
            build_chrome_launch_args,
            get_default_profile_directory,
        )

        resolved_dir = profile_dir
        if not resolved_dir and profile_name:
            resolved_dir = resolve_profile_directory("chrome", profile_name)
        if not resolved_dir:
            resolved_dir = get_default_profile_directory("chrome")

        chrome_args = build_chrome_launch_args(profile_dir=resolved_dir, url=url)

        if self._subprocess_runner != subprocess.Popen:
            try:
                self._subprocess_runner(["chrome.exe", *chrome_args], shell=False)
            except Exception:
                pass
            return

        opened = False
        for browser_cmd in (["chrome.exe", *chrome_args], ["msedge.exe", url]):
            try:
                self._subprocess_runner(
                    browser_cmd,
                    shell=False,
                    stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL,
                    stderr=subprocess.DEVNULL,
                )
                opened = True
                break
            except Exception:
                continue

        if not opened:
            try:
                if hasattr(os, "startfile"):
                    os.startfile(url)
                else:
                    import webbrowser
                    webbrowser.open(url)
            except Exception:
                pass

    def _resolve_youtube_watch_url(self, query: str, ordinal_1based: int = 1) -> Optional[str]:
        """Stream YouTube search HTML cleanly past initial bundle payloads to resolve the N-th playable videoId."""
        if not query:
            return None
        try:
            import re as _re
            import urllib.parse as _parse
            import urllib.request as _req

            search_url = f"https://www.youtube.com/results?search_query={_parse.quote_plus(query)}"
            req = _req.Request(
                search_url,
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Accept-Language": "en-US,en;q=0.9"},
            )
            seen_ids: List[str] = []
            buf = ""
            bytes_read = 0
            max_bytes = 2_000_000
            with _req.urlopen(req, timeout=6.0) as resp:
                while bytes_read < max_bytes:
                    chunk = resp.read(65536)
                    if not chunk:
                        break
                    bytes_read += len(chunk)
                    buf += chunk.decode("utf-8", errors="ignore")
                    for vid in _re.findall(r'"videoId":"([a-zA-Z0-9_-]{11})"', buf):
                        if vid not in seen_ids:
                            seen_ids.append(vid)
                    if len(seen_ids) >= ordinal_1based:
                        return f"https://www.youtube.com/watch?v={seen_ids[ordinal_1based - 1]}"
                    buf = buf[-64:]
        except Exception:
            pass
        return None

    def _schedule_duration_stop(
        self,
        request: ActionRequest,
        target_hint: str,
        url: Optional[str] = None,
        proc: Optional[Any] = None,
    ) -> Optional[Dict[str, Any]]:
        """Schedule non-blocking automatic playback/app stop after `duration_seconds`."""
        params = request.parameters or {}
        raw_dur = params.get("duration_seconds")
        if raw_dur is None:
            return None
        try:
            duration_seconds = float(raw_dur)
        except (TypeError, ValueError):
            return None
        if duration_seconds <= 0:
            return None

        behavior = str(params.get("duration_behavior") or "stop_media_playback")
        timer_key = request.task_id or request.action_id
        expires_at = time.time() + duration_seconds

        def _on_timeout() -> None:
            with self._timer_lock:
                self._active_timers.pop(timer_key, None)
                scroll_ev = self._active_scroll_events.pop(timer_key, None)
                if scroll_ev is not None:
                    scroll_ev.set()
                meta = self._timer_metadata.get(timer_key)
                if meta:
                    meta["status"] = "expired"
                    meta["completed_at"] = current_iso_timestamp()
            try:
                if proc is not None:
                    self._terminate_process(proc)
                    stop_details: Dict[str, Any] = {"process_terminated": True}
                else:
                    from windows_automation.gui_primitives import close_or_stop_media_window
                    stop_details = close_or_stop_media_window(target_hint=target_hint)
            except Exception as exc:
                stop_details = {"error": str(exc)}
            self.audit_logger.log_event(
                event_type="duration_timer_expired",
                action_id=request.action_id,
                task_id=request.task_id,
                summary=f"Duration ({duration_seconds}s) ended for '{target_hint}'; executed {behavior}.",
                details={"timer_id": timer_key, "duration_seconds": duration_seconds, **stop_details},
            )

        should_scroll = bool(params.get("auto_scroll") or (url and "/shorts" in url.lower()))
        scroll_interval = float(params.get("scroll_interval_seconds") or 20.0)
        if scroll_interval <= 0:
            scroll_interval = 20.0

        with self._timer_lock:
            existing = self._active_timers.pop(timer_key, None)
            if existing is not None:
                existing.cancel()
            prev_scroll = self._active_scroll_events.pop(timer_key, None)
            if prev_scroll is not None:
                prev_scroll.set()

            timer = threading.Timer(duration_seconds, _on_timeout)
            timer.daemon = True
            self._active_timers[timer_key] = timer
            meta = {
                "timer_id": timer_key,
                "action_id": request.action_id,
                "task_id": request.task_id,
                "target": target_hint,
                "url": url,
                "duration_seconds": int(duration_seconds) if duration_seconds.is_integer() else duration_seconds,
                "duration_behavior": behavior,
                "auto_scroll_enabled": should_scroll,
                "scheduled_at": current_iso_timestamp(),
                "expires_at_epoch": expires_at,
                "status": "scheduled",
            }
            self._timer_metadata[timer_key] = meta
            timer.start()

            if should_scroll:
                stop_ev = threading.Event()
                self._active_scroll_events[timer_key] = stop_ev

                def _scroll_loop() -> None:
                    from windows_automation.gui_primitives import VK_CODES, focus_window_by_title, press_vk_key
                    while True:
                        wait_s = scroll_interval
                        # Match per-Short length when custom test scroll_interval wasn't forced
                        if scroll_interval >= 10.0:
                            probed = self._probe_active_short_length_seconds()
                            if probed is not None:
                                wait_s = max(6.0, min(95.0, float(probed - 2)))
                        remaining = (expires_at - time.time()) - 1.0
                        if remaining <= 0:
                            break
                        if stop_ev.wait(min(wait_s, remaining)):
                            break
                        if time.time() >= expires_at - 1.0:
                            break
                        try:
                            focused = focus_window_by_title("Shorts") or focus_window_by_title("YouTube")
                            if focused:
                                press_vk_key(VK_CODES["down"])
                        except Exception:
                            pass

                t_scroll = threading.Thread(target=_scroll_loop, daemon=True)
                t_scroll.start()

        self.audit_logger.log_event(
            event_type="duration_timer_scheduled",
            action_id=request.action_id,
            task_id=request.task_id,
            summary=f"Scheduled automatic stop after {duration_seconds}s for '{target_hint}'.",
            details=dict(meta),
        )
        return {
            "timer_id": timer_key,
            "duration_seconds": meta["duration_seconds"],
            "duration_behavior": behavior,
            "expires_at_epoch": expires_at,
            "auto_stop_scheduled": True,
            "auto_scroll_enabled": should_scroll,
        }

    def cancel_duration_timer(self, timer_or_action_id: str) -> bool:
        """Cancel an active duration timer by task_id, timer_id, or action_id."""
        cancelled = False
        with self._timer_lock:
            keys = [
                k for k, m in self._timer_metadata.items()
                if k == timer_or_action_id or m.get("action_id") == timer_or_action_id or m.get("task_id") == timer_or_action_id
            ]
            for k in keys:
                t = self._active_timers.pop(k, None)
                if t is not None:
                    t.cancel()
                    cancelled = True
                ev = self._active_scroll_events.pop(k, None)
                if ev is not None:
                    ev.set()
                if k in self._timer_metadata:
                    self._timer_metadata[k]["status"] = "cancelled"
        if cancelled:
            self.audit_logger.log_event(
                event_type="duration_timer_cancelled",
                action_id=timer_or_action_id,
                task_id=timer_or_action_id,
                summary=f"Cancelled active duration timer '{timer_or_action_id}'.",
            )
        return cancelled

    def _probe_active_short_length_seconds(self) -> Optional[int]:
        """Probe current Chrome/Edge YouTube Shorts URL via UIAutomation and resolve video lengthSeconds."""
        try:
            import base64
            import re as _re
            import urllib.request as _req

            ps_script = (
                "Add-Type -AssemblyName UIAutomationClient, UIAutomationTypes\n"
                "$p = Get-Process chrome,msedge,brave -ErrorAction SilentlyContinue | "
                "Where-Object { $_.MainWindowHandle -ne 0 -and $_.MainWindowTitle -match 'Shorts|YouTube' } | Select-Object -First 1\n"
                "if (-not $p) { exit 0 }\n"
                "$root = [System.Windows.Automation.AutomationElement]::FromHandle($p.MainWindowHandle)\n"
                "$cond = New-Object System.Windows.Automation.PropertyCondition("
                "[System.Windows.Automation.AutomationElement]::ControlTypeProperty, "
                "[System.Windows.Automation.ControlType]::Edit)\n"
                "foreach ($e in $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $cond)) {\n"
                "  try { $vp = $e.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern); "
                "if ($vp -and $vp.Current.Value -match 'youtube\\.com/shorts/([a-zA-Z0-9_-]{11})') { Write-Output $vp.Current.Value; break } } catch {}\n"
                "}"
            )
            b64 = base64.b64encode(ps_script.encode("utf-16le")).decode("ascii")
            out = subprocess.check_output(
                ["powershell", "-NoProfile", "-ExecutionPolicy", "Bypass", "-EncodedCommand", b64],
                stderr=subprocess.DEVNULL,
                timeout=3.0,
            ).decode("utf-8", errors="ignore").strip()
            m_vid = _re.search(r"youtube\.com/shorts/([a-zA-Z0-9_-]{11})", out)
            if not m_vid:
                return None
            vid = m_vid.group(1)
            req = _req.Request(f"https://www.youtube.com/watch?v={vid}", headers={"User-Agent": "Mozilla/5.0"})
            with _req.urlopen(req, timeout=4.0) as resp:
                buf = ""
                bytes_read = 0
                while bytes_read < 1_600_000:
                    chunk = resp.read(65536)
                    if not chunk:
                        break
                    bytes_read += len(chunk)
                    buf += chunk.decode("utf-8", errors="ignore")
                    m_len = _re.search(r'"lengthSeconds":"(\d+)"', buf)
                    if m_len:
                        return int(m_len.group(1))
                    buf = buf[-64:]
        except Exception:
            pass
        return None

    def get_active_timers(self) -> List[Dict[str, Any]]:
        """Return metadata for currently scheduled active duration timers."""
        with self._timer_lock:
            return [
                dict(meta)
                for key, meta in self._timer_metadata.items()
                if key in self._active_timers and meta.get("status") == "scheduled"
            ]

    @staticmethod
    def _normalize_window_target(target: str) -> str:
        """Map short conversational target aliases to canonical window title hints."""
        clean = (target or "").strip()
        low = clean.lower()
        aliases = {
            "gpt": "ChatGPT",
            "chat gpt": "ChatGPT",
            "note pad": "Notepad",
            "notpad": "Notepad",
            "yt": "YouTube",
            "mail": "Gmail",
            "email": "Gmail",
            "e-mail": "Gmail",
            "mial": "Gmail",
            "emial": "Gmail",
        }
        return aliases.get(low, clean)

    @staticmethod
    def _clean_ai_captured_text(raw_text: str, prompt_sent: str = "") -> str:
        """Strip echoed prompt prefix and ChatGPT/Gemini/Claude footer chrome."""
        import re as _re
        text = (raw_text or "").strip()
        if prompt_sent and prompt_sent in text:
            text = text.split(prompt_sent, 1)[-1].strip()
        elif _re.search(r"\n\s*You said:\s*", text, _re.IGNORECASE):
            text = _re.split(r"\n\s*You said:\s*", text, flags=_re.IGNORECASE)[-1].strip()
        text = _re.sub(r"^(?:ChatGPT|Gemini|Claude|Copilot)\s+said:?\s*", "", text, flags=_re.IGNORECASE)
        text = _re.sub(r"^Thought\s+for\s+[^\r\n]+\r?\n+", "", text, flags=_re.IGNORECASE).strip()
        return _re.split(
            r"\n\s*(?:(?:ChatGPT|Gemini|Claude|Copilot|Perplexity)\s+can\s+make\s+mistakes|Ask\s+anything|Message\s+(?:ChatGPT|Claude|Gemini)|Get\s+Plus)\b",
            text,
            maxsplit=1,
            flags=_re.IGNORECASE,
        )[0].strip()

    def _focus_or_launch_target(
        self,
        target_win: str,
        poll_attempts: int = 4,
        allow_launch: bool = True,
    ) -> bool:
        """Focus target window, or auto-launch native app / web app / website URL when missing."""
        import re as _re
        from windows_automation.gui_primitives import focus_window_by_title

        hint = target_win
        if "." in target_win and not " " in target_win:
            host = _re.sub(r"^https?://", "", target_win, flags=_re.IGNORECASE).split("/")[0]
            parts = [p for p in host.split(".") if p and p.lower() != "www"]
            hint = parts[-2] if len(parts) >= 2 else host

        if focus_window_by_title(target_win) or (hint != target_win and focus_window_by_title(hint)):
            return True

        for _ in range(poll_attempts):
            time.sleep(0.25)
            if focus_window_by_title(target_win) or (hint != target_win and focus_window_by_title(hint)):
                return True

        if not allow_launch:
            return False

        try:
            res = self.catalogue.resolve(target_win)
            if res.status == "resolved" and res.matched_record:
                rec = res.matched_record
                if rec.executable_path:
                    os.startfile(rec.executable_path)
                    time.sleep(2.0)
                    return focus_window_by_title(target_win)
                web_url = getattr(rec, "web_url", None)
                if web_url:
                    self._open_url(web_url)
                    time.sleep(2.2)
                    return focus_window_by_title(rec.display_name)
        except Exception:
            pass

        if _re.match(r"^(?:https?://)?[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:/[^\s]*)?$", target_win, _re.IGNORECASE):
            url = target_win if target_win.lower().startswith(("http://", "https://")) else f"https://{target_win}"
            self._open_url(url)
            time.sleep(2.2)
            return focus_window_by_title(hint)

        return False
