import { chromium } from 'playwright-core';
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');

const args = process.argv.slice(2);
const getArg = (flag, fallback) => {
  const idx = args.indexOf(flag);
  return idx !== -1 && args[idx + 1] && !args[idx + 1].startsWith('--') ? args[idx + 1] : fallback;
};

const PASS = getArg('--pass', 'anim_baseline');
const PORT = getArg('--port', '4173');
const COMPARE_AGAINST = getArg('--compare-against', null);
const SEED = 1337;
const CLIP_DURATION_SEC = 10.0;
const CLIP_FPS = 24;

const BASE_URL = `http://127.0.0.1:${PORT}`;
const OUT_DIR = path.join(REPO_ROOT, 'qa', 'out', PASS);
const TMP_FRAMES_ROOT = path.join(OUT_DIR, '_tmp_frames');

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.mkdirSync(TMP_FRAMES_ROOT, { recursive: true });

function findFontArg() {
  const candidates = [
    'C:/Windows/Fonts/consola.ttf',
    'C:/Windows/Fonts/arial.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      return p.replace(/:/g, '\\:');
    }
  }
  return null;
}

const FONT_FILE_ESCAPED = findFontArg();

async function isServerListening(url) {
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 1200);
    const res = await fetch(url, { signal: ctrl.signal });
    clearTimeout(timer);
    return res.ok || res.status < 500;
  } catch {
    return false;
  }
}

async function ensurePreviewServer() {
  if (await isServerListening(BASE_URL)) {
    return { owned: false, stop: async () => {} };
  }

  const viteBin = path.join(REPO_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  const child = fs.existsSync(viteBin)
    ? spawn(process.execPath, [viteBin, 'preview', '--port', String(PORT), '--host', '127.0.0.1', '--strictPort'], {
        cwd: REPO_ROOT,
        stdio: 'ignore',
        windowsHide: true,
      })
    : spawn(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['vite', 'preview', '--port', String(PORT), '--host', '127.0.0.1', '--strictPort'], {
        cwd: REPO_ROOT,
        stdio: 'ignore',
        windowsHide: true,
        shell: process.platform === 'win32',
      });

  const deadline = Date.now() + 18000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      throw new Error(`vite preview exited early with code ${child.exitCode}`);
    }
    if (await isServerListening(BASE_URL)) {
      return {
        owned: true,
        stop: async () => {
          if (child.exitCode !== null) return;
          try {
            if (process.platform === 'win32' && child.pid) {
              execFileSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
            } else {
              child.kill('SIGTERM');
            }
          } catch {
            // ignore shutdown race
          }
        },
      };
    }
    await new Promise((r) => setTimeout(r, 200));
  }

  try {
    child.kill('SIGTERM');
  } catch {
    // ignore
  }
  throw new Error(`Timed out waiting for vite preview at ${BASE_URL}`);
}

class CdpVideoRecorder {
  constructor(page, name, maxWidth = 1280, maxHeight = 720) {
    this.page = page;
    this.dir = path.join(TMP_FRAMES_ROOT, name);
    this.maxWidth = maxWidth;
    this.maxHeight = maxHeight;
    fs.mkdirSync(this.dir, { recursive: true });
    this.frames = [];
    this.cdp = null;
    this.active = false;
  }

  async start() {
    this.cdp = await this.page.context().newCDPSession(this.page);
    this.active = true;
    this.cdp.on('Page.screencastFrame', async (evt) => {
      if (!this.active) return;
      const idx = this.frames.length;
      const fname = `f_${String(idx).padStart(5, '0')}.jpg`;
      const fpath = path.join(this.dir, fname);
      fs.writeFileSync(fpath, Buffer.from(evt.data, 'base64'));
      const ts =
        typeof evt.metadata?.timestamp === 'number' ? evt.metadata.timestamp : Date.now() / 1000;
      this.frames.push({ file: fpath, ts });
      try {
        await this.cdp.send('Page.screencastFrameAck', { sessionId: evt.sessionId });
      } catch {
        // page may be closing
      }
    });
    await this.cdp.send('Page.startScreencast', {
      format: 'jpeg',
      quality: 90,
      maxWidth: this.maxWidth,
      maxHeight: this.maxHeight,
      everyNthFrame: 1,
    });
  }

  async stopAndEncode(mp4Path, targetDurationSec = CLIP_DURATION_SEC, fps = CLIP_FPS) {
    this.active = false;
    if (this.cdp) {
      try {
        await this.cdp.send('Page.stopScreencast');
      } catch {
        // ignore
      }
      try {
        await this.cdp.detach();
      } catch {
        // ignore
      }
    }

    if (this.frames.length < 2) {
      throw new Error(
        `Not enough screencast frames captured (${this.frames.length}) for ${mp4Path}`,
      );
    }

    const rawDurations = [];
    let rawTotal = 0;
    for (let i = 0; i < this.frames.length; i++) {
      const cur = this.frames[i];
      const next = this.frames[i + 1];
      const d = next ? Math.min(Math.max(next.ts - cur.ts, 0.004), 0.35) : 1 / fps;
      rawDurations.push(d);
      rawTotal += d;
    }

    const timeScale = targetDurationSec / Math.max(rawTotal, 0.1);
    const concatPath = path.join(this.dir, 'concat.txt');
    const lines = [];
    let encodedDuration = 0;

    for (let i = 0; i < this.frames.length; i++) {
      const dur = Math.max(0.004, rawDurations[i] * timeScale);
      encodedDuration += dur;
      const escaped = this.frames[i].file.replace(/\\/g, '/').replace(/'/g, "'\\''");
      lines.push(`file '${escaped}'`);
      lines.push(`duration ${dur.toFixed(5)}`);
    }
    const lastEsc = this.frames[this.frames.length - 1].file
      .replace(/\\/g, '/')
      .replace(/'/g, "'\\''");
    lines.push(`file '${lastEsc}'`);
    fs.writeFileSync(concatPath, lines.join('\n'), 'utf8');

    execFileSync(
      'ffmpeg',
      [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        concatPath,
        '-t',
        targetDurationSec.toFixed(3),
        '-vf',
        'scale=1280:720:force_original_aspect_ratio=decrease,pad=1280:720:(ow-iw)/2:(oh-ih)/2,format=yuv420p',
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-crf',
        '21',
        '-r',
        String(fps),
        '-movflags',
        '+faststart',
        mp4Path,
      ],
      { stdio: 'pipe' },
    );

    return {
      frameCount: this.frames.length,
      fps,
      rawDurationSec: +rawTotal.toFixed(2),
      durationSec: +Math.min(encodedDuration, targetDurationSec).toFixed(2),
      mp4Path: path.relative(REPO_ROOT, mp4Path).replace(/\\/g, '/'),
    };
  }
}

function runFfmpegTileWithOptionalDrawtext(inputArgs, filterPrefix, tileExpr, outPath) {
  const drawText = FONT_FILE_ESCAPED
    ? `,drawtext=fontfile='${FONT_FILE_ESCAPED}':text='%{pts\\:hms}':x=8:y=8:fontsize=16:fontcolor=white:box=1:boxcolor=black@0.65:boxborderw=3`
    : '';
  try {
    execFileSync(
      'ffmpeg',
      [
        '-y',
        ...inputArgs,
        '-vf',
        `${filterPrefix}${drawText},${tileExpr}`,
        '-frames:v',
        '1',
        '-update',
        '1',
        '-loglevel',
        'error',
        outPath,
      ],
      { stdio: 'pipe' },
    );
  } catch {
    execFileSync(
      'ffmpeg',
      [
        '-y',
        ...inputArgs,
        '-vf',
        `${filterPrefix},${tileExpr}`,
        '-frames:v',
        '1',
        '-update',
        '1',
        '-loglevel',
        'error',
        outPath,
      ],
      { stdio: 'pipe' },
    );
  }
}

function generateContactSheet(mp4Path, outPngPath) {
  // 5x4 = 20 frames sampled every 0.5s across 10.0s clip
  runFfmpegTileWithOptionalDrawtext(
    ['-i', mp4Path],
    'fps=2,scale=384:216',
    'tile=5x4:padding=4:margin=4:color=0x14161a',
    outPngPath,
  );
  return path.relative(REPO_ROOT, outPngPath).replace(/\\/g, '/');
}

function generateBurstSheet(mp4Path, startSec, outPngPath) {
  // 4x4 = 16 frames sampled every 0.08s (12.5 fps) over a ~1.35s window
  const safeStart = Math.max(0, startSec).toFixed(2);
  runFfmpegTileWithOptionalDrawtext(
    ['-i', mp4Path],
    `trim=start=${safeStart}:duration=1.40,fps=12.5,scale=400:225`,
    'tile=4x4:padding=4:margin=4:color=0x14161a',
    outPngPath,
  );
  return path.relative(REPO_ROOT, outPngPath).replace(/\\/g, '/');
}

function generateComparisonArtifacts(prevPass, clipBaseNames) {
  const prevDir = path.join(REPO_ROOT, 'qa', 'out', prevPass);
  if (!fs.existsSync(prevDir)) {
    throw new Error(`--compare-against pass directory not found: ${prevDir}`);
  }
  const comparisons = [];
  for (const clipName of clipBaseNames) {
    const prevPng = path.join(prevDir, `contact_${clipName}.png`);
    const currPng = path.join(OUT_DIR, `contact_${clipName}.png`);
    const outPng = path.join(OUT_DIR, `compare_${clipName}.png`);
    let pngRel = null;
    if (fs.existsSync(prevPng) && fs.existsSync(currPng)) {
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-i',
          prevPng,
          '-i',
          currPng,
          '-filter_complex',
          'hstack=inputs=2',
          '-frames:v',
          '1',
          '-update',
          '1',
          '-loglevel',
          'error',
          outPng,
        ],
        { stdio: 'pipe' },
      );
      pngRel = path.relative(REPO_ROOT, outPng).replace(/\\/g, '/');
    }

    const prevMp4 = path.join(prevDir, `${clipName}.mp4`);
    const currMp4 = path.join(OUT_DIR, `${clipName}.mp4`);
    const outMp4 = path.join(OUT_DIR, `compare_${clipName}.mp4`);
    let mp4Rel = null;
    if (fs.existsSync(prevMp4) && fs.existsSync(currMp4)) {
      execFileSync(
        'ffmpeg',
        [
          '-y',
          '-i',
          prevMp4,
          '-i',
          currMp4,
          '-filter_complex',
          '[0:v][1:v]hstack=inputs=2,format=yuv420p[v]',
          '-map',
          '[v]',
          '-c:v',
          'libx264',
          '-preset',
          'fast',
          '-crf',
          '21',
          '-r',
          String(CLIP_FPS),
          '-movflags',
          '+faststart',
          '-loglevel',
          'error',
          outMp4,
        ],
        { stdio: 'pipe' },
      );
      mp4Rel = path.relative(REPO_ROOT, outMp4).replace(/\\/g, '/');
    }

    comparisons.push({ clip: clipName, comparePng: pngRel, compareMp4: mp4Rel });
  }
  return comparisons;
}

async function waitFrames(page, count = 6) {
  await page.evaluate(
    (n) =>
      new Promise((resolve) => {
        let i = 0;
        const step = () => {
          if (++i >= n) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    count,
  );
}

async function detectWebGLInfo(page) {
  return page.evaluate(() => {
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl2') || c.getContext('webgl');
      if (!gl) return { renderer: 'unavailable', vendor: 'unavailable' };
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      const renderer = ext
        ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL))
        : String(gl.getParameter(gl.RENDERER));
      const vendor = ext
        ? String(gl.getParameter(ext.UNMASKED_VENDOR_WEBGL))
        : String(gl.getParameter(gl.VENDOR));
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      return { renderer, vendor };
    } catch {
      return { renderer: 'error', vendor: 'error' };
    }
  });
}

function createErrorTracker() {
  return {
    consoleErrors: 0,
    pageErrors: 0,
    requestFailed: 0,
    details: [],
  };
}

function attachErrorListeners(page, tracker, tag) {
  page.on('console', (msg) => {
    const type = msg.type();
    const text = msg.text();
    if (type === 'error' || (/webgl|shader|three\./i.test(text) && type === 'warning')) {
      tracker.consoleErrors += 1;
      tracker.details.push(`[${tag}][console.${type}] ${text}`);
    }
  });
  page.on('pageerror', (err) => {
    tracker.pageErrors += 1;
    tracker.details.push(`[${tag}][pageerror] ${err.message}`);
  });
  page.on('requestfailed', (req) => {
    tracker.requestFailed += 1;
    tracker.details.push(
      `[${tag}][requestfailed] ${req.url()} (${req.failure()?.errorText ?? 'unknown'})`,
    );
  });
}

async function launchBrowser() {
  const launchArgs = [
    '--use-gl=angle',
    '--enable-webgl',
    '--ignore-gpu-blocklist',
    '--enable-unsafe-swiftshader',
    '--disable-background-timer-throttling',
    '--disable-renderer-backgrounding',
  ];
  for (const channel of ['chrome', 'msedge']) {
    try {
      return await chromium.launch({
        channel,
        headless: true,
        args: launchArgs,
      });
    } catch {
      // try next channel
    }
  }
  throw new Error('Could not launch Chrome or Edge via playwright-core');
}

async function dismissTransientModals(page) {
  await page.evaluate(() => {
    if (!window.__game) return;
    for (let guard = 0; guard < 6; guard++) {
      const st = window.__game.getState();
      if (st.phase === 'levelup') {
        window.__game.selectUpgrade(0);
      } else if (st.phase === 'chest') {
        const btn = document.querySelector('[data-act="closeChest"], button');
        if (btn) btn.click();
        else break;
      } else {
        break;
      }
    }
  });
}

async function advanceGameTime(page, deltaGameSec, { keysAt = null, events = null, maxWallMs = 45000 } = {}) {
  const startState = await page.evaluate(() => window.__game.getState());
  const startGameTime = startState.timeSec ?? 0;
  const wallStart = Date.now();
  const heldKeys = new Set();
  const fired = new Set();

  try {
    while (Date.now() - wallStart < maxWallMs) {
      await dismissTransientModals(page);
      const st = await page.evaluate(() => window.__game.getState());
      const elapsedGame = (st.timeSec ?? 0) - startGameTime;

      if (events) {
        for (let i = 0; i < events.length; i++) {
          if (!fired.has(i) && elapsedGame >= events[i].at) {
            fired.add(i);
            await events[i].fn(page);
          }
        }
      }

      if (keysAt) {
        const desired = new Set(elapsedGame >= deltaGameSec ? [] : keysAt(elapsedGame));
        for (const k of heldKeys) {
          if (!desired.has(k)) {
            await page.keyboard.up(k);
            heldKeys.delete(k);
          }
        }
        for (const k of desired) {
          if (!heldKeys.has(k)) {
            await page.keyboard.down(k);
            heldKeys.add(k);
          }
        }
      }

      if (elapsedGame >= deltaGameSec) break;
      await page.waitForTimeout(40);
    }
  } finally {
    for (const k of heldKeys) {
      await page.keyboard.up(k).catch(() => {});
    }
  }
}

async function setupFreshClipPage(browser, errorTracker, tag) {
  const ctx = await browser.newContext({
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
  });
  const page = await ctx.newPage();
  attachErrorListeners(page, errorTracker, tag);

  await page.goto(`${BASE_URL}/?seed=${SEED}`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__game), { timeout: 20000 });
  const webgl = await detectWebGLInfo(page);

  await page.evaluate((seed) => {
    window.__game.setSeed(seed);
    window.__game.startGame();
    window.__game.setPlayerInvulnerable(true);
  }, SEED);
  await waitFrames(page, 6);

  return { ctx, page, webgl };
}

async function recordClipWithMetrics(browser, errorTracker, spec) {
  const { ctx, page, webgl } = await setupFreshClipPage(browser, errorTracker, spec.name);
  try {
    await spec.setup(page);
    await advanceGameTime(page, 0.7, { maxWallMs: 12000 });

    const recorder = new CdpVideoRecorder(page, spec.name, 1280, 720);
    await recorder.start();

    await advanceGameTime(page, CLIP_DURATION_SEC, {
      keysAt: spec.keysAt,
      events: spec.events,
      maxWallMs: 55000,
    });

    const endState = await page.evaluate(() => ({
      state: window.__game.getState(),
      animState: window.__game.getAnimState?.() ?? null,
    }));

    const mp4Abs = path.join(OUT_DIR, `${spec.name}.mp4`);
    const videoInfo = await recorder.stopAndEncode(mp4Abs, CLIP_DURATION_SEC, CLIP_FPS);
    const contactSheet = generateContactSheet(
      mp4Abs,
      path.join(OUT_DIR, `contact_${spec.name}.png`),
    );

    let burstSheet = null;
    if (spec.burst) {
      burstSheet = generateBurstSheet(
        mp4Abs,
        spec.burst.startSec,
        path.join(OUT_DIR, spec.burst.fileName),
      );
    }

    await page.close();
    return {
      name: spec.name,
      webgl,
      ...videoInfo,
      contactSheet,
      burstSheet,
      drawCalls: endState.state.drawCalls,
      triangles: endState.state.triangles,
      fps: endState.state.fps,
      playerEnd: endState.state.player,
      enemyCountEnd: endState.state.enemyCount,
      animStateEnd: endState.animState,
    };
  } finally {
    await ctx.close();
  }
}

const OCTAGON_DIRS = [
  ['KeyW'],
  ['KeyW', 'KeyD'],
  ['KeyD'],
  ['KeyS', 'KeyD'],
  ['KeyS'],
  ['KeyS', 'KeyA'],
  ['KeyA'],
  ['KeyW', 'KeyA'],
];

const CLIP_SPECS = [
  {
    name: '01_idle',
    setup: async (page) => {
      await page.evaluate(() => {
        window.__game.setAnimQaCamera(true, 4.2, 1.7, 24);
        window.__game.setAutoWeaponsEnabled(false);
        window.__game.setWavesEnabled(false);
        window.__game.clearEnemies();
      });
      // Walk onto sloped South-North dirt trail (x ~ 1.0, z ~ 11.5) so terrain slope & boots stay 100% grass-free
      await advanceGameTime(page, 1.48, {
        keysAt: (t) => (t < 1.36 ? ['KeyS'] : ['KeyD']),
        maxWallMs: 12000,
      });
    },
    keysAt: () => [],
    events: [],
    burst: null,
  },
  {
    name: '02_run_circles',
    setup: async (page) => {
      await page.evaluate(() => {
        window.__game.setAnimQaCamera(true, 5.2, 2.2, 20);
        window.__game.setAutoWeaponsEnabled(false);
        window.__game.setWavesEnabled(false);
        window.__game.clearEnemies();
      });
    },
    keysAt: (t) => {
      if (t >= 8.5) return [];
      const idx = Math.floor(t / 0.45) % OCTAGON_DIRS.length;
      const base = OCTAGON_DIRS[idx];
      if (t >= 4.0 && t < 7.0) {
        return [...base, 'ShiftLeft'];
      }
      return base;
    },
    events: [],
    burst: { startSec: 4.45, fileName: 'burst_turn.png' },
  },
  {
    name: '03_attacks',
    setup: async (page) => {
      await page.evaluate(() => {
        window.__game.setAnimQaCamera(true, 4.8, 2.0, 30);
        window.__game.setWavesEnabled(false);
        window.__game.clearEnemies();
        window.__game.setAutoWeaponsEnabled(true);
        window.__game.spawnAnimTarget('chuchuBlue', 0.35, 2.1);
        window.__game.spawnAnimTarget('chuchuBlue', -0.65, 2.6);
        window.__game.spawnAnimTarget('boko', 0.15, 3.3);
      });
    },
    keysAt: (t) => (t < 0.35 ? ['KeyS'] : []),
    events: [
      {
        at: 1.2,
        fn: (p) => p.evaluate(() => window.__game.triggerHeroAction('slash1', 0.48)),
      },
      {
        at: 2.2,
        fn: (p) => p.evaluate(() => window.__game.triggerHeroAction('slash2', 0.48)),
      },
      {
        at: 3.3,
        fn: (p) => p.evaluate(() => window.__game.setAutoWeaponsEnabled(false)),
      },
      {
        at: 3.6,
        fn: (p) => p.evaluate(() => window.__game.triggerHeroAction('spinAttack', 0.78)),
      },
      {
        at: 5.2,
        fn: (p) => p.evaluate(() => window.__game.triggerHeroAction('bowShot', 0.72)),
      },
      {
        at: 6.8,
        fn: (p) => p.evaluate(() => window.__game.triggerHeroAction('slash1', 0.48)),
      },
      {
        at: 7.5,
        fn: (p) => p.evaluate(() => window.__game.triggerHeroAction('slash2', 0.48)),
      },
      {
        at: 8.4,
        fn: (p) => p.evaluate(() => window.__game.triggerHeroAction('spinAttack', 0.78)),
      },
    ],
    burst: { startSec: 6.72, fileName: 'burst_slash.png' },
  },
  {
    name: '04_hit_and_death',
    setup: async (page) => {
      await page.evaluate(() => {
        window.__game.setAnimQaCamera(true, 4.6, 1.9, 25);
        window.__game.setAutoWeaponsEnabled(false);
        window.__game.setWavesEnabled(false);
        window.__game.clearEnemies();
      });
    },
    keysAt: (t) => {
      if (t < 2.4) return ['KeyD'];
      if (t < 4.5) return ['KeyW'];
      if (t < 6.0) return ['KeyS'];
      return [];
    },
    events: [
      { at: 1.0, fn: (p) => p.evaluate(() => window.__game.triggerHeroHit(0, 1)) },
      { at: 2.2, fn: (p) => p.evaluate(() => window.__game.triggerHeroHit(0, -1)) },
      { at: 3.5, fn: (p) => p.evaluate(() => window.__game.triggerHeroHit(1, 0)) },
      { at: 4.8, fn: (p) => p.evaluate(() => window.__game.triggerHeroHit(-1, 0)) },
      { at: 6.5, fn: (p) => p.evaluate(() => window.__game.triggerHeroDeath()) },
    ],
    burst: { startSec: 6.45, fileName: 'burst_hit_death.png' },
  },
  {
    name: '05_swarm_4type',
    setup: async (page) => {
      await page.evaluate(() => {
        window.__game.setAnimQaCamera(false);
        window.__game.setWavesEnabled(false);
        window.__game.spawnAnimSwarm();
        window.__game.setAutoWeaponsEnabled(true);
      });
    },
    keysAt: (t) => {
      const phase = Math.floor(t / 1.25) % 4;
      if (phase === 0) return ['KeyW'];
      if (phase === 1) return ['KeyD'];
      if (phase === 2) return ['KeyS'];
      return ['KeyA'];
    },
    events: [],
    burst: { startSec: 4.15, fileName: 'burst_windup.png' },
  },
];

async function main() {
  const server = await ensurePreviewServer();
  const errorTracker = createErrorTracker();
  const browser = await launchBrowser();
  const clipResults = [];

  try {
    for (const spec of CLIP_SPECS) {
      const res = await recordClipWithMetrics(browser, errorTracker, spec);
      clipResults.push(res);
    }

    const comparisons = COMPARE_AGAINST
      ? generateComparisonArtifacts(
          COMPARE_AGAINST,
          CLIP_SPECS.map((s) => s.name),
        )
      : null;

    const swarmClip = clipResults.find((c) => c.name === '05_swarm_4type') ?? clipResults[clipResults.length - 1];
    const totalErrors =
      errorTracker.consoleErrors + errorTracker.pageErrors + errorTracker.requestFailed;

    const telemetry = {
      pass: PASS,
      seed: SEED,
      port: Number(PORT),
      compareAgainst: COMPARE_AGAINST,
      timestamp: new Date().toISOString(),
      consoleErrors: errorTracker.consoleErrors,
      pageErrors: errorTracker.pageErrors,
      requestFailed: errorTracker.requestFailed,
      drawCalls: swarmClip?.drawCalls ?? 0,
      triangles: swarmClip?.triangles ?? 0,
      fps: swarmClip?.fps ?? 0,
      webgl: clipResults[0]?.webgl ?? null,
      errors: {
        total: totalErrors,
        consoleErrors: errorTracker.consoleErrors,
        pageErrors: errorTracker.pageErrors,
        requestFailed: errorTracker.requestFailed,
        details: errorTracker.details,
      },
      clips: clipResults,
      comparisons,
    };

    fs.writeFileSync(path.join(OUT_DIR, 'telemetry.json'), JSON.stringify(telemetry, null, 2), 'utf8');
    console.log(JSON.stringify(telemetry, null, 2));

    if (totalErrors > 0) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    await server.stop();
    try {
      fs.rmSync(TMP_FRAMES_ROOT, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
