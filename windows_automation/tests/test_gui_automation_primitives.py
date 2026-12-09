import unittest
from unittest.mock import patch, MagicMock
from windows_automation.schemas import ActionRequest
from windows_automation.executor import WindowsAutomationExecutor
from windows_automation.policy import WindowsActionPolicy


class TestGuiAutomationPrimitives(unittest.TestCase):
    def setUp(self):
        self.policy = WindowsActionPolicy()
        self.executor = WindowsAutomationExecutor(policy=self.policy)

    def test_navigate_url_action(self):
        req = ActionRequest(
            action_id="act-nav-1",
            task_id="task-1",
            action_name="navigate_url",
            target="https://chatgpt.com",
            parameters={"profile_name": "LOKI"}
        )
        with patch.object(self.executor, "_open_url") as mock_open:
            res = self.executor.execute(req)
            self.assertEqual(res.status, "completed")
            self.assertEqual(res.verification_status, "verified")
            mock_open.assert_called_once_with("https://chatgpt.com", profile_dir=None, profile_name="LOKI")

    def test_type_text_action(self):
        req = ActionRequest(
            action_id="act-type-1",
            task_id="task-1",
            action_name="type_text",
            target="notepad",
            parameters={"text": "Hello World", "press_enter": True}
        )
        with patch("windows_automation.gui_primitives.type_text") as mock_type, \
             patch("windows_automation.gui_primitives.focus_window_by_title") as mock_focus:
            res = self.executor.execute(req)
            self.assertEqual(res.status, "completed")
            mock_focus.assert_called_once_with("notepad")
            mock_type.assert_called_once_with("Hello World", press_enter=True)

    def test_clipboard_copy_action(self):
        req = ActionRequest(
            action_id="act-clip-copy",
            task_id="task-1",
            action_name="clipboard_copy",
            target="active_window"
        )
        with patch("windows_automation.gui_primitives.clipboard_copy", return_value="Sample Copied Output") as mock_copy:
            res = self.executor.execute(req)
            self.assertEqual(res.status, "completed")
            mock_copy.assert_called_once()
            self.assertEqual(res.verification.details.get("copied_text"), "Sample Copied Output")

    def test_clipboard_paste_action(self):
        req = ActionRequest(
            action_id="act-clip-paste",
            task_id="task-1",
            action_name="clipboard_paste",
            target="notepad",
            parameters={"text": "Pasted text"}
        )
        with patch("windows_automation.gui_primitives.clipboard_paste") as mock_paste:
            res = self.executor.execute(req)
            self.assertEqual(res.status, "completed")
            mock_paste.assert_called_once_with(target_app="notepad", text="Pasted text")

    def test_click_youtube_result_action(self):
        req = ActionRequest(
            action_id="act-yt-click",
            task_id="task-1",
            action_name="click_youtube_result",
            target="active_window",
            parameters={"ordinal_index": 2}
        )
        with patch("windows_automation.gui_primitives.click_youtube_result") as mock_click:
            res = self.executor.execute(req)
            self.assertEqual(res.status, "completed")
            self.assertEqual(res.verification_status, "verified")
            mock_click.assert_called_once_with(ordinal_index=2)
            self.assertEqual(res.verification.details.get("ordinal_index"), 2)

    def test_wait_action(self):
        req = ActionRequest(
            action_id="act-wait-1",
            task_id="task-1",
            action_name="wait",
            target="active_window",
            parameters={"seconds": 0.05}
        )
        res = self.executor.execute(req)
        self.assertEqual(res.status, "completed")
        self.assertEqual(res.verification.details.get("waited_seconds"), 0.05)

    def test_direct_type_text(self):
        from windows_automation.gui_primitives import type_text
        with patch("windows_automation.gui_primitives.send_unicode_char") as mock_char, \
             patch("windows_automation.gui_primitives.press_vk_key") as mock_key:
            type_text("Hi", press_enter=True, delay=0)
            self.assertEqual(mock_char.call_count, 2)
            mock_key.assert_called_once()

    def test_direct_clipboard_copy(self):
        from windows_automation.gui_primitives import clipboard_copy
        with patch("windows_automation.gui_primitives.press_hotkey") as mock_hotkey, \
             patch("windows_automation.gui_primitives.get_clipboard_text", return_value="native_copied"):
            result = clipboard_copy()
            mock_hotkey.assert_called_once_with("ctrl", "c")
            self.assertEqual(result, "native_copied")

    def test_direct_clipboard_paste(self):
        from windows_automation.gui_primitives import clipboard_paste
        with patch("windows_automation.gui_primitives.focus_window_by_title") as mock_focus, \
             patch("windows_automation.gui_primitives.press_hotkey") as mock_hotkey, \
             patch("windows_automation.gui_primitives.set_clipboard_text") as mock_set:
            res = clipboard_paste(target_app="Notepad", text="Text to paste")
            self.assertTrue(res)
            mock_set.assert_called_once_with("Text to paste")
            mock_focus.assert_called_once_with("Notepad")
            mock_hotkey.assert_called_once_with("ctrl", "v")

    def test_direct_click_youtube_result(self):
        from windows_automation.gui_primitives import click_youtube_result
        with patch("windows_automation.gui_primitives.focus_window_by_title", return_value=True), \
             patch("windows_automation.gui_primitives.mouse_click") as mock_mouse:
            res = click_youtube_result(ordinal_index=3)
            self.assertTrue(res)
            mock_mouse.assert_called_once()
            cx, cy = mock_mouse.call_args[0]
            self.assertGreater(cx, 0)
            self.assertGreater(cy, 0)

    def test_prompt_ai_chat_action(self):
        req = ActionRequest(
            action_id="act-ai-1",
            task_id="task-1",
            action_name="prompt_ai_chat",
            target="ChatGPT",
            parameters={
                "prompt": "write an email to my manager",
                "delay_before_type": 0.0,
                "use_clipboard": True,
            }
        )
        with patch("windows_automation.gui_primitives.focus_window_by_title", return_value=True) as mock_focus, \
             patch("windows_automation.gui_primitives.clipboard_paste", return_value=True) as mock_paste, \
             patch("windows_automation.gui_primitives.press_vk_key") as mock_vk:
            res = self.executor.execute(req)
            self.assertEqual(res.status, "completed")
            self.assertEqual(res.verification_status, "verified")
            mock_focus.assert_called_once_with("ChatGPT")
            mock_paste.assert_called_once_with(target_app="ChatGPT", text="write an email to my manager")
            mock_vk.assert_called_once()

    def test_capture_ai_response_action(self):
        req = ActionRequest(
            action_id="act-cap-1",
            task_id="task-1",
            action_name="capture_ai_response",
            target="ChatGPT",
            parameters={"delay_before_capture": 0.0, "prompt_sent": "write email"},
        )
        with patch("windows_automation.gui_primitives.focus_window_by_title", return_value=True), \
             patch("windows_automation.gui_primitives.press_hotkey") as mock_hk, \
             patch("windows_automation.gui_primitives.set_clipboard_text") as mock_set, \
             patch("windows_automation.gui_primitives.get_clipboard_text", return_value="write email\nDear Manager, ..."):
            res = self.executor.execute(req)
            self.assertEqual(res.status, "completed")
            self.assertEqual(res.verification.details["captured_text"], "Dear Manager, ...")
            self.assertEqual(mock_hk.call_count, 2)
            mock_set.assert_called_once_with("Dear Manager, ...")

    def test_batch_download_action(self):
        req = ActionRequest(
            action_id="act-dl-1",
            task_id="task-1",
            action_name="batch_download",
            target="Downloads",
            parameters={"items": ["python cheatsheet", "react docs"]},
        )
        with patch.object(self.executor, "_open_url") as mock_open:
            res = self.executor.execute(req)
            self.assertEqual(res.status, "completed")
            self.assertEqual(res.verification.details["downloaded_count"], 2)
            self.assertEqual(mock_open.call_count, 2)

    def test_gmail_compose_prefill_guards_double_paste(self):
        # Step 4: open_website('gmail') with text pre-fills URL and flags gmail_compose_prefilled
        req_open = ActionRequest(
            action_id="act-gm-1",
            task_id="task-gm",
            action_name="open_website",
            target="gmail",
            parameters={"text": "Dear Manager,\nPlease approve leave."},
        )
        with patch.object(self.executor, "_open_url") as mock_open:
            res_open = self.executor.execute(req_open)
            self.assertEqual(res_open.status, "completed")
            self.assertTrue(res_open.verification.details.get("gmail_compose_prefilled"))
            called_url = mock_open.call_args[0][0]
            self.assertIn("mail.google.com/mail/?view=cm", called_url)

        # Step 5: clipboard_paste('Gmail') with gmail_compose_prefilled=True skips Ctrl+V so To: box stays clean
        req_paste = ActionRequest(
            action_id="act-gm-2",
            task_id="task-gm",
            action_name="clipboard_paste",
            target="Gmail",
            parameters={"text": "Dear Manager,\nPlease approve leave.", "gmail_compose_prefilled": True},
        )
        with patch("windows_automation.gui_primitives.clipboard_paste") as mock_paste:
            res_paste = self.executor.execute(req_paste)
            self.assertEqual(res_paste.status, "completed")
            mock_paste.assert_not_called()

    def test_play_video_resolves_nth_video_url_dynamically(self):
        req = ActionRequest(
            action_id="act-yt-nth",
            task_id="task-yt",
            action_name="play_video",
            target="1",
            parameters={"search_query": "lofi hip hop"},
        )
        fake_html = b'"videoId":"firstVid123" "videoId":"secondVid99" "videoId":"thirdVid888"'
        mock_resp = unittest.mock.MagicMock()
        mock_resp.read.return_value = fake_html
        mock_resp.__enter__.return_value = mock_resp
        with patch("urllib.request.urlopen", return_value=mock_resp), \
             patch.object(self.executor, "_open_url") as mock_open:
            res = self.executor.execute(req)
            self.assertEqual(res.status, "completed")
            self.assertEqual(res.verification.method, "youtube_nth_video_url")
            mock_open.assert_called_once_with(
                "https://www.youtube.com/watch?v=secondVid99",
                profile_dir=None,
                profile_name=None,
            )


    def test_type_text_with_delay_before_type_and_focus(self):
        req = ActionRequest(
            action_id="act-type-chatgpt",
            task_id="task-chatgpt",
            action_name="type_text",
            target="ChatGPT",
            parameters={
                "text": "write an email to my manager",
                "press_enter": True,
                "delay_before_type": 0.05,
            }
        )
        with patch("windows_automation.gui_primitives.focus_window_by_title", return_value=True) as mock_focus, \
             patch("windows_automation.gui_primitives.type_text") as mock_type:
            res = self.executor.execute(req)
            self.assertEqual(res.status, "completed")
            self.assertEqual(res.verification_status, "verified")
            mock_focus.assert_called_once_with("ChatGPT")
            mock_type.assert_called_once_with("write an email to my manager", press_enter=True)

    def test_clipboard_paste_with_delay_before_type(self):
        req = ActionRequest(
            action_id="act-paste-gemini",
            task_id="task-gemini",
            action_name="clipboard_paste",
            target="Gemini",
            parameters={
                "text": "what is python",
                "delay_before_type": 0.05,
            }
        )
        with patch("windows_automation.gui_primitives.focus_window_by_title", return_value=True) as mock_focus, \
             patch("windows_automation.gui_primitives.clipboard_paste") as mock_paste:
            res = self.executor.execute(req)
            self.assertEqual(res.status, "completed")
            self.assertEqual(res.verification_status, "verified")
            mock_focus.assert_called_once_with("Gemini")
            mock_paste.assert_called_once_with(target_app="Gemini", text="what is python")

    def test_click_youtube_result_brings_foreground(self):
        req = ActionRequest(
            action_id="act-yt-click-1",
            task_id="task-yt",
            action_name="click_youtube_result",
            target="YouTube",
            parameters={
                "ordinal_index": 1,
                "delay_before_click": 0.05,
            }
        )
        with patch("windows_automation.gui_primitives.focus_window_by_title", return_value=True) as mock_focus, \
             patch("windows_automation.gui_primitives.click_youtube_result") as mock_click:
            res = self.executor.execute(req)
            self.assertEqual(res.status, "completed")
            self.assertEqual(res.verification_status, "verified")
            mock_focus.assert_called_once_with("YouTube")
            mock_click.assert_called_once_with(ordinal_index=1, target="YouTube")

    def test_vk_codes_letters_use_uppercase_win32_virtual_keys(self):
        from windows_automation.gui_primitives import VK_CODES
        self.assertEqual(VK_CODES["a"], 0x41)
        self.assertEqual(VK_CODES["c"], 0x43)
        self.assertEqual(VK_CODES["v"], 0x56)
        self.assertEqual(VK_CODES["x"], 0x58)
        self.assertEqual(VK_CODES["z"], 0x5A)

    def test_youtube_watch_url_resolver_reads_past_350kb(self):
        # YouTube initial HTML often places videoId past byte 900,000; ensure streaming resolver finds it
        pad = b" " * 920_000
        payload = pad + b'{"videoId":"W0DM5lcj6mw"}'

        class FakeResp:
            def __init__(self, data: bytes):
                self._data = data
                self._pos = 0

            def read(self, n: int = -1) -> bytes:
                if self._pos >= len(self._data):
                    return b""
                if n is None or n < 0:
                    n = len(self._data) - self._pos
                out = self._data[self._pos:self._pos + n]
                self._pos += len(out)
                return out

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

        with patch("urllib.request.urlopen", return_value=FakeResp(payload)):
            url = self.executor._resolve_youtube_watch_url("believer", ordinal_1based=1)
            self.assertEqual(url, "https://www.youtube.com/watch?v=W0DM5lcj6mw")

    def test_vk_codes_media_keys(self):
        from windows_automation.gui_primitives import VK_CODES
        self.assertEqual(VK_CODES["media_stop"], 0xB2)
        self.assertEqual(VK_CODES["media_play_pause"], 0xB3)

    def test_yt_shorts_and_youtube_duration_timers_schedule_and_stop(self):
        import time as _time
        req_shorts = ActionRequest(
            action_id="act-shorts-1",
            task_id="task-shorts-1",
            action_name="search_web_app",
            target="youtube",
            parameters={
                "query": "yt shorts",
                "duration_seconds": 0.2,
                "duration_behavior": "stop_media_playback",
                "auto_scroll": True,
                "scroll_interval_seconds": 0.05,
            },
        )
        with patch.object(self.executor, "_open_url") as mock_open, \
             patch("windows_automation.gui_primitives.focus_window_by_title", return_value=True), \
             patch("windows_automation.gui_primitives.press_vk_key") as mock_vk, \
             patch("windows_automation.gui_primitives.close_or_stop_media_window", return_value={"media_stop_sent": True, "tab_closed": True}) as mock_stop:
            res = self.executor.execute(req_shorts)
            self.assertEqual(res.status, "completed")
            mock_open.assert_called_once_with("https://www.youtube.com/shorts", profile_dir=None, profile_name=None)
            self.assertTrue(res.verification.details.get("auto_stop_scheduled"))
            self.assertTrue(res.verification.details.get("auto_scroll_enabled"))
            self.assertEqual(res.verification.details.get("duration_seconds"), 0.2)
            _time.sleep(0.32)
            mock_stop.assert_called_once()
            self.assertGreaterEqual(mock_vk.call_count, 1)

    def test_duration_timer_can_be_cancelled(self):
        req_yt = ActionRequest(
            action_id="act-yt-600",
            task_id="task-yt-600",
            action_name="search_web_app",
            target="youtube",
            parameters={"query": "youtube", "duration_seconds": 600, "duration_behavior": "stop_media_playback"},
        )
        with patch.object(self.executor, "_open_url") as mock_open:
            res = self.executor.execute(req_yt)
            self.assertEqual(res.status, "completed")
            mock_open.assert_called_once_with("https://www.youtube.com", profile_dir=None, profile_name=None)
            self.assertEqual(len(self.executor.get_active_timers()), 1)
            self.assertTrue(self.executor.cancel_duration_timer("task-yt-600"))
            self.assertEqual(len(self.executor.get_active_timers()), 0)


if __name__ == "__main__":
    unittest.main()
