# Third-Party Notices & Attributions

JM Vertex AI Desktop Companion incorporates ideas and adapted engineering patterns
from the following open-source projects, in compliance with their respective licenses.

---

## 1. OpenUltron (Apache License 2.0)

- **Repository:** https://github.com/codeWithNitish01/OpenUltron
- **Copyright:** Copyright 2026 Nitish (https://github.com/codeWithNitish01)
- **License:** Apache License, Version 2.0 (http://www.apache.org/licenses/LICENSE-2.0)
- **Adapted / Referenced Components:**
  - Windows WinRT built-in OCR capture helper (`desktop/electron/ocr.ps1`, adapted from `src/ultron/server/ocr.ps1`).
  - Win32 foreground external-window exclusion, Alt-key foreground unlock fallback, Windows 11 Notepad `SendInput` pacing (`20ms`), real mouse click/scroll helpers, UI Automation tab reuse and password-field safety patterns (`desktop/electron/win32Helper.ps1`, `desktop/electron/localAutomation.cjs`, inspired by `src/ultron/server/desktop_control.py` and `pc_control.py`).
  - OWASP LLM02/LLM06 secret & PII redaction patterns (`redactSensitiveText`) and confirmation gate for risky/destructive actions (`desktop/electron/jarvisBrain.cjs`, inspired by `src/ultron/server/ultron_safety.py`).
- **Exclusions:** JM Vertex does **not** include OpenUltron's `sentinel` 3D mesh (CC-BY 3.0), WeSpeaker ResNet34 weights (CC-BY 4.0), or the "Ultron" / "Open Ultron" / "OpenJarvis" trademarks.

---

## 2. OpenJarvis (Apache License 2.0)

Upstream NOTICE retained per Apache License 2.0 Section 4(d):

> OpenJarvis
> Copyright The OpenJarvis Authors and contributors.
> Developed at Hazy Research and the Scaling Intelligence Lab, Stanford University.
> Authors: Jon Saad-Falcon, Avanika Narayan, Robby Manihani, Tanvir Bhathal,
> Herumb Shandilya, Hakki Orhun Akengin, Gabriel Bo, Andrew Park, Matthew Hart,
> Caia Costello, Chuan Li, Christopher Re and Azalia Mirhoseini.
> Paper: "OpenJarvis: Personal AI, On Personal Devices", arXiv:2605.17172.
>
> JM Vertex AI Desktop Companion is an independent project and is not affiliated with
> or endorsed by Nitish, the OpenJarvis authors, or Stanford University.
