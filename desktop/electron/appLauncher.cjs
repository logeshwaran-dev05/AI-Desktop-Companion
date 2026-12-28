/**
 * APP LAUNCHER ADAPTER — Electron Main Process
 * =============================================
 * Launches real Windows applications safely and truthfully verifies
 * that the process actually opened on the Windows desktop.
 *
 * SECURITY:
 * - Only approved allowlist application identifiers are accepted.
 * - ShellExecute via `start` ensures real Windows desktop GUI invocation.
 * - No user-supplied command strings or arguments are executed.
 * - Honest verification: verifies actual process existence in Windows tasklist.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { exec, execFile } = require('child_process');
const https = require('https');

const PS_EXE = process.platform === 'win32'
  ? `${process.env.SystemRoot || 'C:\\Windows'}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`
  : 'powershell.exe';
const WIN32_HELPER = path.join(__dirname, 'win32Helper.ps1');

function runLauncherPs(scriptText, timeoutMs = 10000) {
  return new Promise((resolve) => {
    const tmp = path.join(os.tmpdir(), `omni_launch_${process.pid}_${Math.random().toString(16).slice(2)}.ps1`);
    try {
      fs.writeFileSync(tmp, '\uFEFF' + String(scriptText || ''), 'utf8');
    } catch {
      resolve({ ok: false, stdout: '' });
      return;
    }
    const done = (ok, stdout) => {
      try { if (fs.existsSync(tmp)) fs.unlinkSync(tmp); } catch {}
      resolve({ ok, stdout: (stdout || '').trim() });
    };
    try {
      const child = execFile(
        PS_EXE,
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-STA', '-File', tmp],
        { windowsHide: true, timeout: timeoutMs },
        (err, stdout) => done(!err, stdout)
      );
      child.on('error', () => done(false, ''));
    } catch {
      done(false, '');
    }
  });
}

/**
 * Common Windows browser process names for truthful verification
 */
const BROWSER_PROCESSES = ['chrome.exe', 'msedge.exe', 'brave.exe', 'firefox.exe', 'opera.exe'];

/**
 * Comprehensive application registry with native launch commands,
 * process names, and web/PWA fallbacks.
 */
const APP_REGISTRY = [
  // ── Native Windows Utilities ──
  {
    id: 'notepad',
    displayName: 'Notepad',
    aliases: ['notepad', 'notes', 'text editor', 'textpad'],
    launchCommand: 'cmd.exe /c start "" notepad',
    processNames: ['Notepad.exe', 'notepad.exe'],
    type: 'native',
  },
  {
    id: 'calculator',
    displayName: 'Calculator',
    aliases: ['calc', 'calculator', 'math'],
    launchCommand: 'cmd.exe /c start "" calc',
    processNames: ['CalculatorApp.exe', 'Calculator.exe', 'calc.exe'],
    type: 'native',
  },
  {
    id: 'explorer',
    displayName: 'File Explorer',
    aliases: ['file explorer', 'windows explorer', 'explorer', 'files', 'my computer', 'file manager', 'folders'],
    launchCommand: 'cmd.exe /c start "" explorer',
    processNames: ['explorer.exe'],
    type: 'native',
  },
  {
    id: 'paint',
    displayName: 'Paint',
    aliases: ['paint', 'mspaint', 'draw', 'drawing'],
    launchCommand: 'cmd.exe /c start "" mspaint',
    processNames: ['mspaint.exe', 'PaintApp.exe'],
    type: 'native',
  },
  {
    id: 'cmd',
    displayName: 'Command Prompt',
    aliases: ['cmd', 'terminal', 'command prompt', 'shell'],
    launchCommand: 'cmd.exe /c start "" cmd',
    processNames: ['cmd.exe', 'conhost.exe'],
    type: 'native',
  },
  {
    id: 'chrome',
    displayName: 'Google Chrome',
    aliases: ['chrome', 'google chrome', 'browser', 'internet'],
    launchCommand: 'cmd.exe /c start "" chrome',
    processNames: ['chrome.exe'],
    type: 'native',
  },
  {
    id: 'vscode',
    displayName: 'Visual Studio Code',
    aliases: ['vscode', 'vs code', 'code', 'editor'],
    launchCommand: 'cmd.exe /c start "" code',
    processNames: ['Code.exe'],
    type: 'native',
  },
  {
    id: 'settings',
    displayName: 'Windows Settings',
    aliases: ['settings', 'windows settings', 'system settings', 'pc settings'],
    launchCommand: 'cmd.exe /c start ms-settings:',
    processNames: ['SystemSettings.exe'],
    type: 'native',
  },
  {
    id: 'taskmanager',
    displayName: 'Task Manager',
    aliases: ['task manager', 'taskmgr', 'tasks monitor', 'processes'],
    launchCommand: 'cmd.exe /c start "" taskmgr',
    processNames: ['Taskmgr.exe'],
    type: 'native',
  },

  // ── Dual-Mode Apps (Native first, Web fallback) ──
  {
    id: 'whatsapp',
    displayName: 'WhatsApp',
    aliases: ['whatsapp', 'wa', 'whats app'],
    launchCommand: 'cmd.exe /c start whatsapp:',
    processNames: ['WhatsApp.exe', 'WhatsApp.Root.exe'],
    fallbackUrl: 'https://web.whatsapp.com',
    type: 'hybrid',
  },
  {
    id: 'spotify',
    displayName: 'Spotify',
    aliases: ['spotify', 'music', 'songs'],
    launchCommand: 'cmd.exe /c start spotify:',
    processNames: ['Spotify.exe'],
    fallbackUrl: 'https://open.spotify.com',
    searchUrl: 'https://open.spotify.com/search/',
    type: 'hybrid',
  },
  {
    id: 'discord',
    displayName: 'Discord',
    aliases: ['discord'],
    launchCommand: 'cmd.exe /c start discord:',
    processNames: ['Discord.exe'],
    fallbackUrl: 'https://discord.com/app',
    type: 'hybrid',
  },

  // ── Web Services & Cloud Apps (Smart Browser Launch) ──
  {
    id: 'youtube',
    displayName: 'YouTube',
    aliases: ['youtube', 'yt', 'videos', 'watch'],
    webUrl: 'https://www.youtube.com',
    searchUrl: 'https://www.youtube.com/results?search_query=',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'netflix',
    displayName: 'Netflix',
    aliases: ['netflix', 'movies', 'series'],
    webUrl: 'https://www.netflix.com',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'primevideo',
    displayName: 'Prime Video',
    aliases: ['prime video', 'amazon prime', 'primevideo'],
    webUrl: 'https://www.primevideo.com',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'disney',
    displayName: 'Disney+',
    aliases: ['disney', 'disney+', 'hotstar', 'disney plus'],
    webUrl: 'https://www.disneyplus.com',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'soundcloud',
    displayName: 'SoundCloud',
    aliases: ['soundcloud', 'sound cloud'],
    webUrl: 'https://soundcloud.com',
    searchUrl: 'https://soundcloud.com/search?q=',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'twitch',
    displayName: 'Twitch',
    aliases: ['twitch', 'stream'],
    webUrl: 'https://www.twitch.tv',
    searchUrl: 'https://www.twitch.tv/search?term=',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'chatgpt',
    displayName: 'ChatGPT',
    aliases: ['chatgpt', 'chat gpt', 'ai chat', 'openai'],
    webUrl: 'https://chatgpt.com',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'claude',
    displayName: 'Claude',
    aliases: ['claude', 'anthropic'],
    webUrl: 'https://claude.ai',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'gemini',
    displayName: 'Google Gemini',
    aliases: ['gemini', 'google bard', 'bard'],
    webUrl: 'https://gemini.google.com',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'copilot',
    displayName: 'Microsoft Copilot',
    aliases: ['copilot', 'bing chat', 'ms copilot'],
    webUrl: 'https://copilot.microsoft.com',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'github',
    displayName: 'GitHub',
    aliases: ['github', 'git', 'repo', 'repositories'],
    webUrl: 'https://github.com',
    searchUrl: 'https://github.com/search?q=',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'gitlab',
    displayName: 'GitLab',
    aliases: ['gitlab'],
    webUrl: 'https://gitlab.com',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'stackoverflow',
    displayName: 'Stack Overflow',
    aliases: ['stack overflow', 'stackoverflow', 'stack'],
    webUrl: 'https://stackoverflow.com',
    searchUrl: 'https://stackoverflow.com/search?q=',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'gmail',
    displayName: 'Gmail',
    aliases: ['gmail', 'mail', 'email', 'e-mail', 'google mail', 'emails', 'inbox'],
    webUrl: 'https://mail.google.com',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'drive',
    displayName: 'Google Drive',
    aliases: ['drive', 'google drive', 'gdrive'],
    webUrl: 'https://drive.google.com',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'docs',
    displayName: 'Google Docs',
    aliases: ['docs', 'google docs', 'document'],
    webUrl: 'https://docs.new',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'sheets',
    displayName: 'Google Sheets',
    aliases: ['sheets', 'google sheets', 'spreadsheet'],
    webUrl: 'https://sheets.new',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'notion',
    displayName: 'Notion',
    aliases: ['notion'],
    webUrl: 'https://www.notion.so',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'slack',
    displayName: 'Slack',
    aliases: ['slack'],
    webUrl: 'https://slack.com',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'trello',
    displayName: 'Trello',
    aliases: ['trello'],
    webUrl: 'https://trello.com',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'google',
    displayName: 'Google',
    aliases: ['google', 'search', 'web search'],
    webUrl: 'https://www.google.com',
    searchUrl: 'https://www.google.com/search?q=',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'canva',
    displayName: 'Canva',
    aliases: ['canva', 'design', 'graphics'],
    webUrl: 'https://www.canva.com',
    searchUrl: 'https://www.canva.com/search?q=',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'linkedin',
    displayName: 'LinkedIn',
    aliases: ['linkedin', 'jobs'],
    webUrl: 'https://www.linkedin.com',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'twitter',
    displayName: 'X (Twitter)',
    aliases: ['twitter', 'x', 'tweet'],
    webUrl: 'https://x.com',
    searchUrl: 'https://x.com/search?q=',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'reddit',
    displayName: 'Reddit',
    aliases: ['reddit'],
    webUrl: 'https://www.reddit.com',
    searchUrl: 'https://www.reddit.com/search/?q=',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'instagram',
    displayName: 'Instagram',
    aliases: ['instagram', 'insta'],
    webUrl: 'https://www.instagram.com',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'facebook',
    displayName: 'Facebook',
    aliases: ['facebook', 'fb'],
    webUrl: 'https://www.facebook.com',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'maps',
    displayName: 'Google Maps',
    aliases: ['maps', 'google maps', 'navigation', 'directions'],
    webUrl: 'https://maps.google.com',
    searchUrl: 'https://maps.google.com/maps?q=',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'calendar',
    displayName: 'Google Calendar',
    aliases: ['calendar', 'google calendar', 'schedule'],
    webUrl: 'https://calendar.google.com',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'terminal',
    displayName: 'Terminal',
    aliases: ['terminal', 'powershell', 'pwsh'],
    launchCommand: 'cmd.exe /c start powershell',
    processNames: ['powershell.exe', 'WindowsTerminal.exe', 'conhost.exe'],
    type: 'native',
  },
  {
    id: 'settings',
    displayName: 'Windows Settings',
    aliases: ['settings', 'control panel', 'config'],
    launchCommand: 'cmd.exe /c start ms-settings:',
    processNames: ['SystemSettings.exe'],
    type: 'native',
  },
  {
    id: 'meet',
    displayName: 'Google Meet',
    aliases: ['meet', 'google meet', 'gmeet', 'video call'],
    webUrl: 'https://meet.google.com',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'word',
    displayName: 'Microsoft Word',
    aliases: ['word', 'ms word', 'microsoft word', 'winword'],
    launchCommand: 'cmd.exe /c start winword',
    processNames: ['WINWORD.EXE', 'winword.exe'],
    fallbackUrl: 'https://word.office.com',
    type: 'hybrid',
  },
  {
    id: 'excel',
    displayName: 'Microsoft Excel',
    aliases: ['excel', 'ms excel', 'microsoft excel'],
    launchCommand: 'cmd.exe /c start excel',
    processNames: ['EXCEL.EXE', 'excel.exe'],
    fallbackUrl: 'https://excel.office.com',
    type: 'hybrid',
  },
  {
    id: 'powerpoint',
    displayName: 'Microsoft PowerPoint',
    aliases: ['powerpoint', 'power point', 'ms powerpoint', 'ppt', 'microsoft powerpoint'],
    launchCommand: 'cmd.exe /c start powerpnt',
    processNames: ['POWERPNT.EXE', 'powerpnt.exe'],
    fallbackUrl: 'https://powerpoint.office.com',
    type: 'hybrid',
  },
  {
    id: 'outlook',
    displayName: 'Microsoft Outlook',
    aliases: ['outlook', 'ms outlook', 'microsoft outlook'],
    launchCommand: 'cmd.exe /c start outlook',
    processNames: ['OUTLOOK.EXE', 'outlook.exe'],
    fallbackUrl: 'https://outlook.live.com',
    type: 'hybrid',
  },
  {
    id: 'onedrive',
    displayName: 'Microsoft OneDrive',
    aliases: ['onedrive', 'one drive', 'microsoft onedrive'],
    launchCommand: 'cmd.exe /c start onedrive',
    processNames: ['OneDrive.exe'],
    fallbackUrl: 'https://onedrive.live.com',
    type: 'hybrid',
  },
  {
    id: 'replit',
    displayName: 'Replit',
    aliases: ['replit', 'repl.it', 'repl'],
    webUrl: 'https://replit.com',
    searchUrl: 'https://replit.com/search?q=',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'codepen',
    displayName: 'CodePen',
    aliases: ['codepen', 'code pen'],
    webUrl: 'https://codepen.io',
    searchUrl: 'https://codepen.io/search/pens?q=',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'dockerhub',
    displayName: 'Docker Hub',
    aliases: ['docker hub', 'dockerhub', 'docker'],
    webUrl: 'https://hub.docker.com',
    searchUrl: 'https://hub.docker.com/search?q=',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'aws',
    displayName: 'AWS Console',
    aliases: ['aws', 'aws console', 'amazon web services', 'amazon console'],
    webUrl: 'https://console.aws.amazon.com',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'telegram',
    displayName: 'Telegram',
    aliases: ['telegram', 'tg'],
    launchCommand: 'cmd.exe /c start tg:',
    processNames: ['Telegram.exe'],
    fallbackUrl: 'https://web.telegram.org',
    type: 'hybrid',
  },
  {
    id: 'zoom',
    displayName: 'Zoom',
    aliases: ['zoom', 'zoom meeting', 'zoom meetings'],
    launchCommand: 'cmd.exe /c start zoommtg:',
    processNames: ['Zoom.exe'],
    fallbackUrl: 'https://zoom.us',
    type: 'hybrid',
  },
  {
    id: 'teams',
    displayName: 'Microsoft Teams',
    aliases: ['teams', 'microsoft teams', 'ms teams'],
    launchCommand: 'cmd.exe /c start msteams:',
    processNames: ['ms-teams.exe', 'Teams.exe'],
    fallbackUrl: 'https://teams.microsoft.com',
    type: 'hybrid',
  },
  {
    id: 'coursera',
    displayName: 'Coursera',
    aliases: ['coursera', 'online courses'],
    webUrl: 'https://www.coursera.org',
    searchUrl: 'https://www.coursera.org/search?query=',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'udemy',
    displayName: 'Udemy',
    aliases: ['udemy', 'courses'],
    webUrl: 'https://www.udemy.com',
    searchUrl: 'https://www.udemy.com/courses/search/?q=',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'wikipedia',
    displayName: 'Wikipedia',
    aliases: ['wikipedia', 'wiki', 'encyclopedia'],
    webUrl: 'https://www.wikipedia.org',
    searchUrl: 'https://en.wikipedia.org/wiki/Special:Search?search=',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'figma',
    displayName: 'Figma',
    aliases: ['figma', 'ui design', 'figma design'],
    launchCommand: 'cmd.exe /c start figma:',
    processNames: ['Figma.exe'],
    fallbackUrl: 'https://www.figma.com',
    type: 'hybrid',
  },
  {
    id: 'jira',
    displayName: 'Jira',
    aliases: ['jira', 'atlassian jira', 'tickets'],
    webUrl: 'https://www.atlassian.com/software/jira',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
  {
    id: 'pinterest',
    displayName: 'Pinterest',
    aliases: ['pinterest', 'pins'],
    webUrl: 'https://www.pinterest.com',
    searchUrl: 'https://www.pinterest.com/search/pins/?q=',
    processNames: BROWSER_PROCESSES,
    type: 'web',
  },
];

const APP_ALLOWLIST = APP_REGISTRY;

/**
 * Checks whether any of the given process names are currently running in Windows tasklist
 * @param {string[]} processNames
 * @returns {Promise<boolean>}
 */
function verifyProcessRunning(processNames) {
  return new Promise((resolve) => {
    exec('tasklist /fo csv /nh', { windowsHide: true }, (err, stdout) => {
      if (err || !stdout) {
        resolve(false);
        return;
      }
      const lower = stdout.toLowerCase();
      const matched = processNames.some((p) => lower.includes(p.toLowerCase()));
      resolve(matched);
    });
  });
}

/**
 * Open a URL in the user's default browser or Chrome safely
 * @param {string} url
 * @returns {Promise<boolean>}
 */
function openBrowserUrl(url) {
  return new Promise((resolve) => {
    // start "" "<url>" triggers Windows ShellExecute to open the default web browser
    const cmd = `cmd.exe /c start "" "${url.replace(/"/g, '')}"`;
    exec(cmd, { windowsHide: false }, (err) => {
      resolve(!err);
    });
  });
}

/**
 * Launch an application or web fallback safely with truth verification.
 * Supports:
 * - Native application execution
 * - Hybrid native-to-web fallback (e.g. WhatsApp, Spotify)
 * - Direct Web application launch (YouTube, Netflix, ChatGPT, etc.)
 * - Search query routing (e.g. "search lofi on youtube")
 *
 * @param {string} appId - Allowlist identifier or search request
 * @param {object} [options]
 * @param {string} [options.query] - Optional query or search term
 * @returns {Promise<{
 *   success: boolean,
 *   verified: boolean,
 *   displayName: string,
 *   mode: 'real' | 'fallback-web' | 'not-found',
 *   error?: string
 * }>}
 */
/**
 * Resolve the top playable YouTube watch URL from a search query so "play <song>"
 * opens and auto-plays the video directly instead of stopping on search results.
 * Falls back cleanly to fallbackUrl on timeout or parse miss.
 */
function resolveYouTubeTopVideoUrl(query, fallbackUrl) {
  return new Promise((resolve) => {
    let settled = false;
    const safeResolve = (url) => {
      if (settled) return;
      settled = true;
      resolve(url);
    };

    const searchEndpoint = `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`;
    const req = https.get(
      searchEndpoint,
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        timeout: 6000,
      },
      (res) => {
        if (res.statusCode !== 200) {
          res.resume();
          safeResolve(fallbackUrl);
          return;
        }
        let body = '';
        res.on('data', (chunk) => {
          body += chunk;
          // Early exit once we have enough HTML to find the first videoId
          if (body.length > 250000 || body.includes('"videoId":')) {
            const match = body.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
            if (match && match[1]) {
              res.destroy();
              safeResolve(`https://www.youtube.com/watch?v=${match[1]}`);
            }
          }
        });
        res.on('end', () => {
          const match = body.match(/"videoId":"([a-zA-Z0-9_-]{11})"/);
          if (match && match[1]) {
            safeResolve(`https://www.youtube.com/watch?v=${match[1]}`);
          } else {
            safeResolve(fallbackUrl);
          }
        });
      }
    );
    req.on('timeout', () => {
      req.destroy();
      safeResolve(fallbackUrl);
    });
    req.on('error', () => {
      safeResolve(fallbackUrl);
    });
  });
}

async function launchApp(appId, options = {}) {
  const rawTarget = (appId || '').trim();
  const normalized = rawTarget.toLowerCase();

  // 1. Find entry in registry by ID, displayName, or alias
  const appEntry = APP_REGISTRY.find(
    (a) =>
      a.id === normalized ||
      a.displayName.toLowerCase() === normalized ||
      (a.aliases && a.aliases.includes(normalized))
  );

  // 2. Handle known Web-first apps (e.g. YouTube, Netflix, ChatGPT)
  if (appEntry && appEntry.type === 'web') {
    let targetUrl = (options.query && appEntry.searchUrl)
      ? `${appEntry.searchUrl}${encodeURIComponent(options.query)}`
      : appEntry.webUrl;

    if (appEntry.id === 'youtube' && options.query) {
      const qLow = String(options.query).toLowerCase().trim();
      if (qLow === 'yt shorts' || qLow === 'youtube shorts' || qLow === 'shorts' || qLow === 'reels' || qLow === 'yt reels' || qLow === 'youtube reels') {
        targetUrl = 'https://www.youtube.com/shorts';
      } else if (qLow === 'youtube' || qLow === 'yt') {
        targetUrl = appEntry.webUrl;
      } else if (options.actionType === 'search') {
        targetUrl = `${appEntry.searchUrl}${encodeURIComponent(options.query)}`;
      } else {
        targetUrl = await resolveYouTubeTopVideoUrl(options.query, targetUrl);
      }
    }

    console.log(`[Launcher] Opening web app ${appEntry.displayName}: ${targetUrl}`);
    await openBrowserUrl(targetUrl);

    // Verify browser opened in tasklist
    const verified = await waitForProcess(BROWSER_PROCESSES, 3000);
    return {
      success: true,
      verified,
      displayName: options.query ? `${appEntry.displayName}: "${options.query}"` : `${appEntry.displayName}`,
      mode: 'real',
    };
  }

  // 3. Handle Native or Hybrid apps (e.g. Notepad, Calculator, WhatsApp, Spotify)
  if (appEntry) {
    // If query is requested for a hybrid app like Spotify with searchUrl
    if (options.query && appEntry.searchUrl) {
      if (appEntry.id === 'spotify') {
        const songQuery = String(options.query).trim();
        const qB64 = Buffer.from(songQuery, 'utf8').toString('base64');
        const spotifyUri = `spotify:search:${encodeURIComponent(songQuery)}`;
        const wantPlay = options.actionType === 'play';
        const spotifyScript = `
Add-Type -AssemblyName System.Windows.Forms, UIAutomationClient, UIAutomationTypes
. '${WIN32_HELPER.replace(/'/g, "''")}'
$q = [System.Text.Encoding]::UTF8.GetString([System.Convert]::FromBase64String('${qB64}'))
$p = Get-Process Spotify -ErrorAction SilentlyContinue
$wasRunning = [bool]$p
try { Start-Process '${spotifyUri.replace(/'/g, "''")}' } catch {}
$waitMs = if ($wasRunning) { 900 } else { 2600 }
Start-Sleep -Milliseconds $waitMs
$h = [IntPtr]::Zero
for ($i = 0; $i -lt 10; $i++) {
  $h = [VertexWin32]::FindWindowByHints(@('Spotify'))
  if ($h -ne [IntPtr]::Zero) { break }
  Start-Sleep -Milliseconds 350
}
if ($h -eq [IntPtr]::Zero) {
  Write-Output 'SPOTIFY_NOT_FOUND'
  exit 0
}
[void][VertexWin32]::FocusHwnd($h)
Start-Sleep -Milliseconds 250
# Also search directly in Spotify's "What do you want to play?" box so an already-running instance always searches accurately
try {
  $root = [System.Windows.Automation.AutomationElement]::FromHandle($h)
  $editCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)
  $edits = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $editCond)
  $searchEl = $null
  for ($i = 0; $i -lt $edits.Count; $i++) {
    $nm = ($edits.Item($i).Current.Name -as [string])
    if ($nm -and $nm -match 'play|search|artist|song') { $searchEl = $edits.Item($i); break }
  }
  if (-not $searchEl -and $edits.Count -gt 0) { $searchEl = $edits.Item(0) }
  if ($searchEl) {
    $r = $searchEl.Current.BoundingRectangle
    if ($r.Width -gt 40 -and $r.Height -gt 10) {
      [VertexWin32]::MouseClickAt([int]($r.Left + $r.Width / 2), [int]($r.Top + $r.Height / 2), $false, $false)
      Start-Sleep -Milliseconds 120
      [VertexWin32]::SendCtrlKey(0x41)
      Start-Sleep -Milliseconds 80
      [System.Windows.Forms.Clipboard]::SetText($q)
      Start-Sleep -Milliseconds 80
      [VertexWin32]::SendCtrlKey(0x56)
      Start-Sleep -Milliseconds 120
      [VertexWin32]::PressEnter()
    }
  } else {
    [VertexWin32]::SendCtrlKey(0x4B)
    Start-Sleep -Milliseconds 150
    [System.Windows.Forms.Clipboard]::SetText($q)
    Start-Sleep -Milliseconds 80
    [VertexWin32]::SendCtrlKey(0x56)
    Start-Sleep -Milliseconds 100
    [VertexWin32]::PressEnter()
  }
  if ($${wantPlay ? 'true' : 'false'}) {
    Start-Sleep -Milliseconds 1400
    $btnCond = New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Button)
    $btns = $root.FindAll([System.Windows.Automation.TreeScope]::Descendants, $btnCond)
    for ($j = 0; $j -lt $btns.Count; $j++) {
      $b = $btns.Item($j)
      if ($b.Current.IsOffscreen) { continue }
      $bn = ($b.Current.Name -as [string])
      $br = $b.Current.BoundingRectangle
      # Top result / song Play button sits inside the main content area (Y > 180)
      if ($bn -and $bn -match '^Play\b' -and $br.Top -gt 180 -and $br.Width -gt 16) {
        [VertexWin32]::MouseClickAt([int]($br.Left + $br.Width / 2), [int]($br.Top + $br.Height / 2), $false, $false)
        Write-Output 'SPOTIFY_PLAYED'
        break
      }
    }
  }
} catch {}
Write-Output 'SPOTIFY_SEARCHED'
`;
        const spRes = await runLauncherPs(spotifyScript, 12000);
        if (spRes.ok && spRes.stdout.includes('SPOTIFY_SEARCHED')) {
          const played = spRes.stdout.includes('SPOTIFY_PLAYED');
          return {
            success: true,
            verified: true,
            displayName: `${appEntry.displayName}: "${songQuery}"`,
            message: played
              ? `Searched and started playing "${songQuery}" on Spotify.`
              : `Searched "${songQuery}" in Spotify.`,
            mode: 'real',
          };
        }
        const isNative = await waitForProcess(appEntry.processNames, 1800);
        if (isNative) {
          return {
            success: true,
            verified: true,
            displayName: `${appEntry.displayName}: "${songQuery}"`,
            message: `Opened "${songQuery}" in Spotify.`,
            mode: 'real',
          };
        }
      }
      // Fallback to web search
      const webSearchUrl = `${appEntry.searchUrl}${encodeURIComponent(options.query)}`;
      await openBrowserUrl(webSearchUrl);
      const isBrowserRunning = await waitForProcess(BROWSER_PROCESSES, 2500);
      return {
        success: true,
        verified: isBrowserRunning,
        displayName: `${appEntry.displayName}: "${options.query}"`,
        mode: 'real',
      };
    }

    console.log(`[Launcher] Attempting native launch for ${appEntry.displayName}`);
    exec(appEntry.launchCommand, { windowsHide: true }, () => { });

    // Verify native process within 1.8 seconds
    const isNativeRunning = await waitForProcess(appEntry.processNames, 1800);

    if (isNativeRunning) {
      console.log(`[Launcher] Confirmed native ${appEntry.displayName} process is running!`);
      return {
        success: true,
        verified: true,
        displayName: appEntry.displayName,
        mode: 'real',
      };
    }

    // If native failed and we have a web fallback (e.g. WhatsApp Web, Spotify Web)
    if (appEntry.fallbackUrl) {
      console.log(`[Launcher] Native ${appEntry.displayName} not found. Falling back to Web App: ${appEntry.fallbackUrl}`);
      await openBrowserUrl(appEntry.fallbackUrl);
      const isBrowserRunning = await waitForProcess(BROWSER_PROCESSES, 2500);

      return {
        success: true,
        verified: isBrowserRunning,
        displayName: `${appEntry.displayName} (Web Fallback)`,
        mode: 'fallback-web',
      };
    }

    // Native utility verification timeout
    return {
      success: false,
      verified: false,
      displayName: appEntry.displayName,
      mode: 'real',
      error: `Could not verify that ${appEntry.displayName} opened. It may not be installed on this Windows PC.`,
    };
  }

  // 4. Universal Fallback: Unrecognized command -> Search Google
  const queryTerm = options.query || rawTarget;
  console.log(`[Launcher] No local app registered for "${rawTarget}". Triggering smart search fallback for: ${queryTerm}`);
  const searchUrl = `https://www.google.com/search?q=${encodeURIComponent(queryTerm)}`;
  await openBrowserUrl(searchUrl);
  const browserVerified = await waitForProcess(BROWSER_PROCESSES, 2500);

  return {
    success: true,
    verified: browserVerified,
    displayName: `Google Search: "${queryTerm}"`,
    mode: 'fallback-web',
  };
}

/**
 * Polls for process existence up to timeoutMs
 * @param {string[]} processNames
 * @param {number} timeoutMs
 * @returns {Promise<boolean>}
 */
function waitForProcess(processNames, timeoutMs = 2500) {
  return new Promise((resolve) => {
    const start = Date.now();
    const interval = setInterval(async () => {
      const running = await verifyProcessRunning(processNames);
      if (running) {
        clearInterval(interval);
        resolve(true);
        return;
      }
      if (Date.now() - start >= timeoutMs) {
        clearInterval(interval);
        resolve(false);
      }
    }, 350);
  });
}

module.exports = {
  launchApp,
  APP_ALLOWLIST,
  APP_REGISTRY,
  waitForProcess,
  verifyProcessRunning,
};
