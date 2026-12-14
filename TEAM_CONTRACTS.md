# AI Desktop Companion — Official Team Contracts & Task Roadmap

> **Document Version:** 2.0 (Leadership Transition & Test Release Edition)  
> **Team Lead:** Logeshwaran D (`@logeshwaran-dev05`)  
> **Project Repository:** [https://github.com/logeshwaran-dev05/AI-Desktop-Companion](https://github.com/logeshwaran-dev05/AI-Desktop-Companion)  
> **Target Release:** Test Version Delivery — **Tomorrow by 6:30 PM IST** (30-min buffer before 7:00 PM hard deadline)

---

## 1. Team Organization & Module Ownership

| Member | Role | Primary Module Directory | Core Technical Responsibility |
| :--- | :--- | :--- | :--- |
| **Logeshwaran D** | **Team Lead & Automation Architect** | `windows_automation/`, `desktop/electron/`, `installer/`, `build-installer.ps1` | Universal application discovery, smart multi-path fallback, Win32 process verification, installer `.exe` packaging & laptop distribution |
| **Madhan M** | **Frontend & Avatar Animation Lead** | `desktop/src/`, `desktop/public/`, `landing-page/` | Doraemon 8-frame walk cycle, taskbar docking UI, reactive expression states, web landing page styling & interactive animations |
| **Lalith Prabhu** | **Backend Orchestrator Lead** | `api/` | FastAPI `/tasks` & `/tasks/timers` routes, async task lifecycle state machine, duration-timer cancellation/sync, execution pipeline |
| **New Backend Engineer** | **Intent & Application Fallback Engine** | `ai_engine/`, `api/` | Top-50 Web/PWA application mappings, search query parameter extractor, end-to-end integration tests |
| **Booviha M** | **AI Engine Contributor** | `ai_engine/` | Prompt classification, Faster-Whisper voice transcription, plan step generation |

---

## 2. Release Timeline — Target Submission: 6:30 PM IST (Pure Working Product)

| Time (IST) | Milestone Goal | Expected Deliverable |
| :--- | :--- | :--- |
| **Tonight - 11:00 AM** | **Core Feature Completion** | Madhan finishes taskbar docking & timer HUD; Lalith Prabhu completes orchestrator timer/status endpoints; Booviha finishes duration/intent extraction. |
| **11:00 AM - 12:30 PM** | **Pull Request Sync & Review** | All feature branches pushed and PRs opened against `main`. Team Lead code review & merge. |
| **12:30 PM - 02:30 PM** | **End-to-End System Integration** | Connect Voice UI &rarr; Backend Orchestrator &rarr; Smart Fallback Launcher. |
| **02:30 PM - 04:30 PM** | **Live Real-World Testing** | Run `Launch-Companion.bat` on clean environments; test real Windows app launches + web fallbacks. |
| **04:30 PM - 06:00 PM** | **Zero-Bug Stability & Build Freeze** | Edge case fixes, crash prevention, process verification checks, and final one-click build packaging. |
| **06:00 PM - 06:30 PM** | **🚀 Working Product Submission** | Hand off tested, fully functional executable package to manager/evaluators. |
| **06:30 PM - 07:00 PM** | **Safety Buffer Window** | Safety margin for live walkthrough and evaluator verification. |

---

## 3. Detailed Teammate Contracts & Ready-to-Use Prompts

Each team member has a specific interface contract. Below are the exact instructions and a **copy-paste prompt** they can paste into their coding assistant or IDE to immediately start working.

---

### 👨‍💻 Contract 1: Madhan M (Frontend & Animations Lead)

* **Files Owned:**
  * `desktop/src/AvatarCharacter.tsx` (Doraemon animations & expressions)
  * `desktop/src/avatarAnimations.css` (CSS keyframes & particle effects)
  * `desktop/src/App.tsx` (Mission Control & desktop state)
  * `desktop/src/launchStateMachine.ts` (Client intent resolver)
* **Setup / Fetch Latest Code:**
  ```powershell
  git remote set-url origin https://github.com/logeshwaran-dev05/AI-Desktop-Companion.git
  git fetch origin
  git checkout -b feature/frontend-taskbar-docking origin/main
  ```
* **Task Objective:**
  1. Add a **"Taskbar Docking" visual mode**: When the companion is idle or seated, render Doraemon sitting or walking directly atop the bottom taskbar.
  2. Implement reactive expressions matching the backend task state:
     * `listening` &rarr; Ear waves / soundwave pulse.
     * `thinking` / `planning` &rarr; Bouncing thought bubble.
     * `success` &rarr; Celebration stars and happy jump.
     * `error` &rarr; Scratching head / exclamation mark.
  3. Ensure click-through works cleanly so the companion never blocks the user from clicking desktop icons or windows.
* **Verification Command:**
  ```powershell
  npm --prefix desktop run build
  ```

> 📋 **Copy-Paste Prompt for Madhan:**
> ```text
> Context: You are working on the AI Desktop Companion frontend (desktop/src/AvatarCharacter.tsx, desktop/src/App.tsx).
> Repo: https://github.com/logeshwaran-dev05/AI-Desktop-Companion
> 
> Task:
> 1. In desktop/src/AvatarCharacter.tsx, polish Doraemon's animations for the taskbar docking mode:
>    - Ensure smooth transitions across states: 'idle', 'walking', 'listening', 'thinking', 'success', 'error'.
>    - In 'listening' state, render subtle soundwave particles around Doraemon's ears.
>    - In 'success' state, show a celebratory bounce/stars.
> 2. Ensure desktop/src/launchStateMachine.ts maps 'youtube', 'spotify', 'netflix', 'chatgpt', 'github', 'gmail', 'notepad', 'calculator', 'explorer' into valid application intents.
> 3. Verify that running `npm run build` inside desktop/ passes with 0 TypeScript errors.
> ```

---

### 👨‍💻 Contract 2: Lalith Prabhu (Backend Orchestrator Lead — Replacing Hariram K S)

* **Files Owned:**
  * `api/main.py` (FastAPI router & timer endpoints)
  * `api/orchestrator.py` (Task & timer execution pipeline)
  * `api/schemas.py` (Request/Response DTOs)
  * `api/tests/test_api_endpoints.py` & `api/tests/test_multistep_orchestration.py`
* **Setup / Fetch Latest Code:**
  ```powershell
  git remote set-url origin https://github.com/logeshwaran-dev05/AI-Desktop-Companion.git
  git fetch origin
  git checkout -b feature/backend-timer-orchestration origin/main
  ```
* **Task Objective (Assigned Active Sprint Work):**
  1. **Expose Duration Timer APIs (`api/main.py` & `api/schemas.py`):**
     - `GET /tasks/timers`: return active duration timers from `orchestrator.adapter.executor.get_active_timers()` (or empty list safely when unavailable).
     - `POST /tasks/{task_id}/cancel-timer`: call `orchestrator.adapter.executor.cancel_duration_timer(task_id)`, update the task record's timer metadata (`timer_status = "cancelled"`), and return confirmation.
  2. **Wire Timer Lifecycle in `api/orchestrator.py`:**
     - Inside `cancel_task(task_id)`: also cancel any running duration timer via `self.adapter.executor.cancel_duration_timer(task_id)`.
     - Propagate `duration_seconds`, `timer_id`, and `expires_at_epoch` from execution verification details into task metadata (`task["timer"]`) cleanly for `/tasks/{task_id}` status polling.
  3. **Write & Pass Unit Tests:**
     - Add tests covering `/tasks/timers`, `/tasks/{task_id}/cancel-timer`, and `cancel_task` timer cleanup.
* **Verification Command:**
  ```powershell
  python -m unittest discover -s api/tests -p "test_*.py"
  ```

> 📋 **Copy-Paste Prompt for Lalith Prabhu:**
> ```text
> Context: You have taken over Backend Orchestration (`api/`) for JM Vertex AI Desktop Companion (replacing Hariram K S). The AI engine already extracts `duration_seconds` (PR #18) and `windows_automation/executor.py` already exposes `get_active_timers()` and `cancel_duration_timer(task_id)`.
> Repo: https://github.com/logeshwaran-dev05/AI-Desktop-Companion
> Branch from latest main: git checkout -b feature/backend-timer-orchestration origin/main
>
> Your Task:
> 1. In `api/orchestrator.py`:
>    - Store active timer info (`timer_id`, `duration_seconds`, `expires_at_epoch`, `status`) on `task["timer"]` when returned in `exec_result.verification.details`.
>    - In `cancel_task(task_id)`, also call `self.adapter.executor.cancel_duration_timer(task_id)` (using getattr guard in case a mock adapter is used) so cancelling a task stops any scheduled auto-stop timer.
>    - Add `list_active_timers()` and `cancel_task_timer(task_id)` helper methods on `TaskOrchestrator`.
> 2. In `api/main.py` and `api/schemas.py`:
>    - Expose `GET /tasks/timers` -> returns active duration timers (`{"timers": [...]}`).
>    - Expose `POST /tasks/{task_id}/cancel-timer` -> cancels the active duration timer for `task_id` cleanly.
> 3. Add unit tests in `api/tests/test_api_endpoints.py` and `api/tests/test_multistep_orchestration.py`, then run:
>    python -m unittest discover -s api/tests -p "test_*.py"
>    Open a PR to `main` when all tests pass.
> ```

---

### 👨‍💻 Contract 3: New Backend Engineer (Intent & Fallback Catalogue)

* **Files Owned:**
  * `ai_engine/planner/task_planner.py` (Command intent parser)
  * `ai_engine/schemas/command_schema.py` (Action schemas)
  * `desktop/electron/appLauncher.cjs` (Web fallback mapping reference)
* **Setup / Fetch Code (First-Time Onboarding):**
  ```powershell
  # 1. Clone our new repository:
  git clone https://github.com/logeshwaran-dev05/AI-Desktop-Companion.git
  cd AI-Desktop-Companion

  # 2. Create your feature branch:
  git checkout -b feature/backend-intent-fallbacks
  ```

> 📋 **Brief Onboarding Prompt for the New Backend Developer:**
> ```text
> Context:
> Welcome to the AI Desktop Companion team! We are building an interactive desktop assistant with a Smart Multi-Path Fallback Engine (it tries opening the native desktop app first; if not installed on the PC, it automatically opens the web service in Google Chrome/Edge, e.g. "Open YouTube" -> opens https://youtube.com in Chrome).
> 
> Your Task:
> 1. In ai_engine/planner/task_planner.py:
>    - Parse commands with target + search query parameters:
>      * "open <app>" -> target="<app>", action="open_application"
>      * "play <query> on youtube" -> target="youtube", action="search_web_app", parameters={"query": "<query>"}
>      * "search <query> on google" -> target="google", action="search_web_app", parameters={"query": "<query>"}
> 2. Expand intent mapping for the Top 50 popular apps:
>    - Media: YouTube, Spotify, Netflix, Prime Video, Disney+
>    - Productivity: Gmail, Google Drive, Docs, ChatGPT, Claude, Notion, Slack
>    - Developer: GitHub, GitLab, Stack Overflow, VS Code, Terminal
>    - Social: WhatsApp, LinkedIn, Twitter/X, Reddit
> 3. Run and verify tests:
>    python -m unittest discover -s ai_engine/tests
> ```

---

### 👨‍💻 Contract 4: Logeshwaran D (Team Lead & Automation Architect)

* **Files Owned:**
  * `windows_automation/`
  * `desktop/electron/`
  * `Launch-Companion.bat`
  * `installer/` & `build-installer.ps1`
  * Repository releases & PR merges
* **Task Objective:**
  1. Maintain 100% passing tests on `windows_automation` (all 19 tests green).
  2. Implement smart multi-path execution in `appLauncher.cjs` (Native &rarr; Web URL &rarr; Web Search).
  3. Manage team branches, review pull requests, and ensure seamless one-click execution via `Launch-Companion.bat`.
  4. Build and distribute the standalone `JM-Vertex-AI-Companion-Setup.exe` installer for specified laptops via `build-installer.ps1`.

---

### 🌐 Contract 5: Web Landing Page & Laptop Distribution (Madhan M & Logeshwaran D)

* **Files Owned:**
  * `landing-page/index.html` (Landing page markup, interactive simulator, specs)
  * `landing-page/style.css` (Cyber Emerald Green theme `#00E676`, responsive design)
  * `landing-page/app.js` (8-frame walk animation, command test bench, FAQ)
  * `landing-page/downloads/` (`JM-Vertex-AI-Companion-Setup.exe` binary)
  * `landing-page/assets/` (Official logo and walk cycle sprites)
* **Testing & Local Preview:**
  ```powershell
  npm run landing
  # Serves on http://localhost:3000
  ```
* **Release Checklist:**
  - [x] Official JM Vertex AI Companion logo and emerald green brand concept incorporated.
  - [x] Download button triggers instant download of `JM-Vertex-AI-Companion-Setup.exe`.
  - [x] Interactive live simulator allows testing "Open YouTube", "Launch Spotify", "Open Notepad".
  - [x] Laptop compatibility matrix displayed (Windows 10/11 64-bit, RAM, Mic).
  - [x] Responsive layout tested for mobile, tablet, and desktop viewports.

---

## 4. Git Collaboration Rules for the Team

To prevent merge conflicts and ensure a professional development workflow:

1. **New Repository Remote**:
   Every member must configure their git remote to the new URL:
   ```powershell
   git remote set-url origin https://github.com/logeshwaran-dev05/AI-Desktop-Companion.git
   git fetch origin
   git branch --set-upstream-to=origin/main main
   ```

2. **Branch Naming Standard**:
   * Frontend: `feature/frontend-<feature-name>`
   * Backend: `feature/backend-<feature-name>`
   * AI Engine: `feature/ai-<feature-name>`
   * Automation: `feature/automation-<feature-name>`

3. **No Direct Pushes to `main`**:
   * Always branch out from `origin/main`.
   * Test your code locally before creating a Pull Request.
   * Open a PR into `main` and request review from `@logeshwaran-dev05`.

4. **Definition of Done (DoD) for Tomorrow 6:30 PM Submission**:
   * [ ] `Launch-Companion.bat` starts both backend and desktop UI without manual intervention.
   * [ ] Doraemon avatar appears smoothly on screen and docks on the taskbar.
   * [ ] Saying or typing *"Open YouTube"* opens YouTube in Chrome/Edge.
   * [ ] Saying or typing *"Open Notepad"* opens Windows Notepad and verifies in tasklist.
   * [ ] All tests pass: `python -m unittest discover -s windows_automation/tests`.
   * [ ] Zero uncaught exceptions in terminal logs.
