/**
 * Regression tests for the audit fixes (Batches 1-3).
 *
 * Plain Node.js, no network, isolated temporary home directory:
 *   node test_audit_fixes.js
 *
 * Each test targets one audit item and would fail on the pre-fix code
 * (item 1, 2, 3, 4, 6, 8, 10-12, 15, 16, 17).
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');
const Module = require('module');

// Isolate all storage/config reads and writes before anything else is required.
const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'meetpilot-audit-test-'));
process.env.USERPROFILE = TMP_HOME;
process.env.HOME = TMP_HOME;
process.env.MEETPILOT_GROQ_IDLE_TIMEOUT_MS = '80';
process.env.MEETPILOT_GEMINI_TIMEOUT_MS = '150';
process.env.MEETPILOT_RECONNECT_DELAY_MS = '15';
delete process.env.MEETPILOT_TELEMETRY;
delete process.env.DEBUG_LIVE;
delete process.env.DEBUG_CONTENT;

// ---------------------------------------------------------------------------
// Fake Electron main-process module: lets sendToRenderer be observed in Node.
// ---------------------------------------------------------------------------
const sentEvents = [];
const fakeElectron = {
    BrowserWindow: {
        getAllWindows: () => [{ webContents: { send: (channel, data) => sentEvents.push({ channel, data }) } }],
    },
    ipcMain: { handle: () => {}, on: () => {}, removeHandler: () => {}, removeAllListeners: () => {} },
    app: { getPath: () => TMP_HOME },
};
const originalLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === 'electron') return fakeElectron;
    return originalLoad.apply(this, arguments);
};

// ---------------------------------------------------------------------------
// Mock @google/genai before gemini.js captures its exports.
// ---------------------------------------------------------------------------
const genai = require('@google/genai');
const mock = {
    sessions: [],
    liveCalls: 0,
    streamCalls: 0,
    generateContentStreamImpl: null,
};
function createFakeSession(opts) {
    const session = {
        opts,
        closed: false,
        sentInputs: [],
        close: async () => {
            if (session.closed) return;
            session.closed = true;
            if (opts && opts.callbacks && typeof opts.callbacks.onclose === 'function') {
                try {
                    opts.callbacks.onclose({ reason: 'closed' });
                } catch (_) {
                    /* ignore */
                }
            }
        },
        sendRealtimeInput: async input => {
            session.sentInputs.push(input);
        },
    };
    return session;
}
genai.GoogleGenAI = class MockGoogleGenAI {
    constructor() {
        this.models = {
            generateContentStream: async params => {
                mock.streamCalls++;
                if (!mock.generateContentStreamImpl) throw new Error('generateContentStream mock not configured');
                return mock.generateContentStreamImpl(params);
            },
        };
        this.live = {
            connect: async opts => {
                mock.liveCalls++;
                const session = createFakeSession(opts);
                mock.sessions.push(session);
                return session;
            },
        };
    }
};

const storage = require('./src/storage');
const gemini = require('./src/utils/gemini');
const windowUtil = require('./src/utils/window');

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function waitFor(cond, timeoutMs = 2500, label = 'condition') {
    const start = Date.now();
    while (!cond()) {
        if (Date.now() - start > timeoutMs) throw new Error(`Timed out waiting for: ${label}`);
        await sleep(5);
    }
}

function sseToken(text) {
    return Buffer.from(`data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n`, 'utf8');
}

/**
 * Fake global.fetch for Groq SSE streams. Steps are consumed in order:
 *   { delayMs, text }  -> yields a token chunk after delayMs
 *   { delayMs, stall: true } -> waits delayMs then hangs until the request signal aborts
 * When steps are exhausted the stream completes.
 */
function mockGroqStream(steps, captured) {
    return (url, init) => {
        const signal = init.signal;
        captured.push({ url, init, body: JSON.parse(init.body) });

        let index = 0;
        let abortPending = null;
        const onAbort = () => {
            if (abortPending) {
                const fail = abortPending;
                abortPending = null;
                fail(signal.reason || new Error('Aborted'));
            }
        };
        if (signal) {
            if (signal.aborted) return Promise.reject(signal.reason || new Error('Aborted'));
            signal.addEventListener('abort', onAbort, { once: true });
        }

        const reader = {
            read: () =>
                new Promise((resolve, reject) => {
                    if (signal && signal.aborted) {
                        reject(signal.reason || new Error('Aborted'));
                        return;
                    }
                    const step = steps[index];
                    if (!step) {
                        resolve({ done: true, value: undefined });
                        return;
                    }
                    const timer = setTimeout(() => {
                        abortPending = null;
                        if (step.stall) {
                            // Hang until the signal aborts the request
                            abortPending = reject;
                            return;
                        }
                        index++;
                        resolve({ done: false, value: sseToken(step.text) });
                    }, step.delayMs || 0);
                    abortPending = err => {
                        clearTimeout(timer);
                        reject(err);
                    };
                }),
        };

        return Promise.resolve({
            ok: true,
            status: 200,
            statusText: 'OK',
            body: { getReader: () => reader },
        });
    };
}

let passed = 0;
let failed = 0;
async function test(name, fn) {
    try {
        await fn();
        console.log(`  [PASS] ${name}`);
        passed++;
    } catch (err) {
        console.error(`  [FAIL] ${name}\n    ${err && err.stack ? err.stack.split('\n').slice(0, 5).join('\n    ') : err}`);
        failed++;
    }
}

(async () => {
    console.log('\n=== Audit fixes: storage ===');

    await test('storage: writes are atomic and a failed save throws without corrupting the old file (item 6)', async () => {
        storage.initializeStorage();
        assert.strictEqual(storage.setApiKey('key-one'), true);
        const credPath = path.join(storage.getConfigDir(), 'credentials.json');
        assert.strictEqual(JSON.parse(fs.readFileSync(credPath, 'utf8')).apiKey, 'key-one');
        assert.ok(!fs.existsSync(credPath + '.tmp'), 'no tmp file left after a successful write');

        // Prove the write goes through a temp file and rename
        const originalRename = fs.renameSync;
        const renameCalls = [];
        fs.renameSync = (from, to) => {
            renameCalls.push([from, to]);
            return originalRename(from, to);
        };
        try {
            storage.setGroqApiKey('groq-1');
        } finally {
            fs.renameSync = originalRename;
        }
        assert.deepStrictEqual(renameCalls, [[credPath + '.tmp', credPath]], 'write must go tmp -> rename');

        // Simulate a crash/failure between write and rename
        fs.renameSync = () => {
            throw new Error('simulated disk failure');
        };
        try {
            assert.throws(() => storage.setApiKey('key-two'), /Failed to write/);
        } finally {
            fs.renameSync = originalRename;
        }
        assert.strictEqual(JSON.parse(fs.readFileSync(credPath, 'utf8')).apiKey, 'key-one', 'old credentials intact');
        assert.ok(!fs.existsSync(credPath + '.tmp'), 'tmp cleaned up after failure');
    });

    await test('storage: fontSize defaults to a number and legacy "medium" is normalized; telemetry defaults off (items 13, 18)', async () => {
        assert.strictEqual(storage.getPreferences().fontSize, 20);
        storage.setPreferences({ fontSize: 'medium' });
        assert.strictEqual(storage.getPreferences().fontSize, 20, 'legacy "medium" becomes 20px');
        storage.updatePreference('fontSize', 99);
        assert.strictEqual(storage.getPreferences().fontSize, 48, 'font size clamped to 48');
        storage.updatePreference('fontSize', 20);
        assert.strictEqual(storage.getPreferences().telemetryEnabled, false);
    });

    console.log('\n=== Audit fixes: reconnect reliability (items 1, 2) ===');

    global.geminiSessionRef = { current: null };

    await test('reconnect: counter resets after a reconnected session delivers a transcript (item 1)', async () => {
        await gemini.closeActiveSession();
        process.env.MEETPILOT_RECONNECT_DELAY_MS = '10';

        const first = await gemini.initializeGeminiSession('test-key', '', 'interview', 'en-US');
        assert.ok(first, 'initial session connected');
        global.geminiSessionRef.current = first;

        let current = first;
        for (let drop = 1; drop <= 4; drop++) {
            const connectsBefore = mock.liveCalls;
            current.opts.callbacks.onclose({ reason: `network drop ${drop}` });
            await waitFor(
                () => global.geminiSessionRef.current && global.geminiSessionRef.current !== current,
                1500,
                `reconnect #${drop}`
            );
            current = global.geminiSessionRef.current;
            assert.strictEqual(mock.liveCalls, connectsBefore + 1, `exactly one reconnect for drop ${drop}`);
            // The reconnected session now delivers a transcript, which must reset the counter
            await current.opts.callbacks.onmessage({
                serverContent: { inputTranscription: { text: `question number ${drop}` } },
            });
        }
        assert.ok(mock.liveCalls >= 5, 'a 4th disconnect still reconnects once transcripts flowed');
        await gemini.closeActiveSession();
    });

    await test('reconnect: closing during the reconnect delay cancels it with no false error (item 2)', async () => {
        global.geminiSessionRef = { current: null };
        await gemini.closeActiveSession();
        process.env.MEETPILOT_RECONNECT_DELAY_MS = '120';
        sentEvents.length = 0;

        const session = await gemini.initializeGeminiSession('test-key', '', 'interview', 'en-US');
        assert.ok(session);
        global.geminiSessionRef.current = session;

        const connectsBefore = mock.liveCalls;
        session.opts.callbacks.onclose({ reason: 'network drop' });
        await sleep(20); // inside the reconnect delay
        assert.strictEqual(mock.liveCalls, connectsBefore, 'reconnect has not connected yet');

        await gemini.closeActiveSession();
        await sleep(260); // well past the configured delay

        assert.strictEqual(mock.liveCalls, connectsBefore, 'no reconnect connection after the user closed');
        assert.strictEqual(global.geminiSessionRef.current, null, 'no session installed after close');
        assert.ok(!sentEvents.some(e => e.channel === 'reconnect-failed'), 'no false reconnect-failed message');
        process.env.MEETPILOT_RECONNECT_DELAY_MS = '15';
    });

    await test('reconnect: a new Start during the delay leaves no orphan session (item 2)', async () => {
        global.geminiSessionRef = { current: null };
        await gemini.closeActiveSession();
        process.env.MEETPILOT_RECONNECT_DELAY_MS = '100';
        sentEvents.length = 0;

        const sessionsBefore = mock.sessions.length;
        const first = await gemini.initializeGeminiSession('test-key', '', 'interview', 'en-US');
        assert.ok(first);
        global.geminiSessionRef.current = first;

        first.opts.callbacks.onclose({ reason: 'network drop' });
        await sleep(20); // inside the reconnect delay

        const second = await gemini.initializeGeminiSession('test-key-2', '', 'interview', 'en-US');
        assert.ok(second, 'new session connected');
        global.geminiSessionRef.current = second;
        const connectsAfterNewStart = mock.liveCalls;

        // Longer than the old hard-coded 2s delay too, so a pending stale reconnect would surface
        await sleep(2300);

        assert.strictEqual(mock.liveCalls, connectsAfterNewStart, 'pending reconnect must not create a second session');
        assert.strictEqual(global.geminiSessionRef.current, second, 'the new session stays active');
        const orphans = mock.sessions.slice(sessionsBefore).filter(s => s !== first && s !== second && !s.closed);
        assert.strictEqual(orphans.length, 0, 'no open orphan sessions');
        assert.ok(!sentEvents.some(e => e.channel === 'reconnect-failed'), 'no false reconnect-failed message');

        await gemini.closeActiveSession();
        process.env.MEETPILOT_RECONNECT_DELAY_MS = '15';
    });

    await test('reconnect: a previous close does not disable reconnection for the next session (item 2)', async () => {
        global.geminiSessionRef = { current: null };
        await gemini.closeActiveSession(); // sets isUserClosing = true with no active session
        process.env.MEETPILOT_RECONNECT_DELAY_MS = '10';

        const session = await gemini.initializeGeminiSession('test-key', '', 'interview', 'en-US');
        assert.ok(session);
        global.geminiSessionRef.current = session;

        const connectsBefore = mock.liveCalls;
        session.opts.callbacks.onclose({ reason: 'network drop' });
        await waitFor(() => mock.liveCalls > connectsBefore, 1500, 'reconnect after a fresh start');
        await waitFor(
            () => global.geminiSessionRef.current && global.geminiSessionRef.current !== session,
            1500,
            'new active session after reconnect'
        );

        await gemini.closeActiveSession();
        process.env.MEETPILOT_RECONNECT_DELAY_MS = '15';
    });

    console.log('\n=== Audit fixes: timeouts and generation (items 3, 4) ===');

    await test('fallback: a hanging Gemini stream times out instead of blocking the queue (item 3)', async () => {
        mock.generateContentStreamImpl = () => new Promise(() => {}); // never settles
        const started = Date.now();
        let timer;
        const guard = new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error('test timeout: sendToGemma did not time out within 2s')), 2000);
        });
        try {
            await Promise.race([gemini.sendToGemma('Why is the sky blue?'), guard]);
            assert.fail('sendToGemma should reject on timeout');
        } catch (err) {
            assert.match(String(err.message), /timed out/i);
        } finally {
            clearTimeout(timer);
        }
        const elapsed = Date.now() - started;
        assert.ok(elapsed < 1500, `fallback timed out promptly (took ${elapsed}ms)`);

        // A normal streaming fallback still works
        mock.generateContentStreamImpl = () =>
            (async function* () {
                yield { text: 'Fallback ' };
                yield { text: 'answer' };
            })();
        await gemini.sendToGemma('Why is the sky blue?');
        mock.generateContentStreamImpl = null;
    });

    await test('groq: an idle stream times out quickly and requests low reasoning effort (item 4)', async () => {
        gemini.initializeNewSession('interview', '');
        const captured = [];
        global.fetch = mockGroqStream([{ delayMs: 0, text: 'partial' }, { delayMs: 20, stall: true }], captured);

        const started = Date.now();
        await assert.rejects(() => gemini.sendToGroq('Explain database indexing'), /timed out/i);
        const elapsed = Date.now() - started;
        assert.ok(elapsed < 1500, `idle timeout fired promptly (took ${elapsed}ms)`);
        assert.strictEqual(captured[0].body.reasoning_effort, 'low', 'gpt-oss requests ask for low reasoning effort');
    });

    await test('groq: slow-but-streaming answers keep resetting the idle timer (item 4)', async () => {
        gemini.initializeNewSession('interview', '');
        const captured = [];
        // 3 chunks with 50ms gaps: total (~100ms) exceeds the 80ms idle timeout, each gap does not
        global.fetch = mockGroqStream(
            [
                { delayMs: 0, text: 'Hello ' },
                { delayMs: 50, text: 'slow ' },
                { delayMs: 50, text: 'world' },
            ],
            captured
        );
        sentEvents.length = 0;

        await gemini.sendToGroq('What is a heap?');
        const streamed = sentEvents
            .filter(e => e.channel === 'new-response' || e.channel === 'update-response')
            .map(e => e.data)
            .pop();
        assert.ok(/Hello slow world/.test(streamed || ''), `answer streamed without being cut off (got: ${streamed})`);
    });

    await test('groq: an empty answer is treated as failure and falls back to Gemini (item 4)', async () => {
        gemini.initializeNewSession('interview', '');
        const captured = [];
        global.fetch = mockGroqStream([], captured); // completes immediately with no tokens
        let fallbackCalls = 0;
        mock.generateContentStreamImpl = () => {
            fallbackCalls++;
            return (async function* () {
                yield { text: 'Fallback answer' };
            })();
        };
        sentEvents.length = 0;

        await gemini.generateAnswer('Explain how a hash map works?');

        assert.strictEqual(fallbackCalls, 1, 'Gemini fallback was used');
        assert.ok(
            sentEvents.some(e => e.channel === 'new-response' && /Fallback answer/.test(e.data)),
            'fallback answer streamed to the renderer'
        );
        assert.strictEqual(captured[0].body.reasoning_effort, 'low');
        mock.generateContentStreamImpl = null;
    });

    console.log('\n=== Audit fixes: screenshot queue and history (item 17) ===');

    await test('screenshots: queued behind a voice answer and remembered by follow-ups (item 17)', async () => {
        gemini.initializeNewSession('interview', '');
        const captured = [];
        const timeline = [];

        // Voice answer: slow, streams two chunks over ~120ms
        global.fetch = (url, init) => {
            captured.push(JSON.parse(init.body));
            timeline.push({ ev: 'groq-start', t: Date.now() });
            // Gaps stay below the 80ms idle timeout while the total stream (~80ms) spans the queue window
            const inner = mockGroqStream(
                [
                    { delayMs: 25, text: 'voice ' },
                    { delayMs: 55, text: 'answer' },
                ],
                []
            );
            return inner(url, init).then(response => {
                const baseReader = response.body.getReader();
                return {
                    ...response,
                    body: {
                        getReader: () => ({
                            read: async () => {
                                const result = await baseReader.read();
                                if (result.done) timeline.push({ ev: 'groq-end', t: Date.now() });
                                return result;
                            },
                        }),
                    },
                };
            });
        };

        // Screenshot answer: starts instantly if not queued
        mock.generateContentStreamImpl = async () => {
            timeline.push({ ev: 'image-start', t: Date.now() });
            return (async function* () {
                await sleep(40);
                yield { text: 'screenshot analysis text' };
            })();
        };

        sentEvents.length = 0;
        const voice = gemini.generateAnswer('Explain the difference between a process and a thread?');
        const shot = gemini.sendImageToGeminiHttp('ZmFrZS1pbWFnZQ==', 'What is on this slide?');
        const [, shotResult] = await Promise.all([voice, shot]);

        assert.strictEqual(shotResult.success, true, 'screenshot completed');
        const imageStart = timeline.find(x => x.ev === 'image-start');
        const groqEnd = timeline.find(x => x.ev === 'groq-end');
        assert.ok(imageStart && groqEnd, 'timeline recorded');
        assert.ok(imageStart.t >= groqEnd.t, 'screenshot analysis started only after the voice answer finished');

        // Follow-up voice question must see the screenshot turn in history
        const followUpCaptured = [];
        global.fetch = (url, init) => {
            followUpCaptured.push(JSON.parse(init.body));
            return mockGroqStream([{ delayMs: 0, text: 'follow-up' }], [])(url, init);
        };
        await gemini.sendToGroq('And what did the screenshot say?');
        const contents = followUpCaptured[0].messages.map(m => `${m.role}:${m.content}`);
        assert.ok(
            contents.some(c => c.startsWith('user:[Screenshot] What is on this slide?')),
            `screenshot prompt present in follow-up history (got: ${JSON.stringify(contents)})`
        );
        assert.ok(
            contents.some(c => c.startsWith('assistant:screenshot analysis text')),
            'screenshot answer present in follow-up history'
        );
        mock.generateContentStreamImpl = null;
    });

    console.log('\n=== Audit fixes: keybinds, security, privacy (items 7-12) ===');

    await test('keybinds: merging keeps defaults and drops the retired erase key (items 7, 8)', async () => {
        const defaults = windowUtil.getDefaultKeybinds('win32');
        assert.strictEqual('emergencyErase' in defaults, false, 'no default global erase shortcut');
        const merged = windowUtil.mergeKeybinds({ moveUp: 'Ctrl+Shift+U', emergencyErase: 'Ctrl+Shift+E' }, 'win32');
        assert.strictEqual(merged.moveUp, 'Ctrl+Shift+U', 'user override kept');
        assert.strictEqual(merged.toggleVisibility, defaults.toggleVisibility, 'missing default restored');
        assert.strictEqual('emergencyErase' in merged, false, 'stale saved erase key dropped');
        assert.strictEqual(windowUtil.getDefaultKeybinds('darwin').toggleVisibility, 'Cmd+\\');
    });

    await test('security: CSP, navigation, logging and cloud/update removal are in place (items 9-12)', async () => {
        const root = __dirname;
        const html = fs.readFileSync(path.join(root, 'src/index.html'), 'utf8');
        assert.ok(/img-src 'self' data:;/.test(html), "img-src restricted to 'self' data:");
        assert.ok(!/img-src[^;]*https:/.test(html), 'remote images are not allowed');
        assert.ok(!/script-src[^;]*unsafe-inline/.test(html), 'inline scripts are not allowed');
        assert.ok(/frame-src https:\/\/forms\.gle https:\/\/docs\.google\.com;/.test(html), 'feedback iframe allowed');

        const windowSrc = fs.readFileSync(path.join(root, 'src/utils/window.js'), 'utf8');
        assert.ok(/will-navigate[\s\S]{0,200}event\.preventDefault\(\);/.test(windowSrc), 'will-navigate always prevented');
        assert.ok(!/parsed\.protocol !== 'file:'/.test(windowSrc), 'file: navigation allowance removed');

        const appSrc = fs.readFileSync(path.join(root, 'src/components/app/CheatingDaddyApp.js'), 'utf8');
        assert.ok(!/raw\.githubusercontent\.com/.test(appSrc), 'update check against upstream removed');
        assert.ok(!/cheatingdaddy\.com\/download/.test(appSrc), 'upstream download link removed');
        assert.ok(!/initializeCloud/.test(appSrc), 'cloud start branch removed');

        assert.ok(!fs.existsSync(path.join(root, 'src/utils/cloud.js')), 'cloud.js removed');

        const preloadSrc = fs.readFileSync(path.join(root, 'src/preload.js'), 'utf8');
        assert.ok(!/initializeCloud|initialize-cloud/.test(preloadSrc), 'cloud API removed from preload');
        assert.ok(/endAudioStream:/.test(preloadSrc), 'endAudioStream exposed in preload');

        const geminiSrc = fs.readFileSync(path.join(root, 'src/utils/gemini.js'), 'utf8');
        assert.ok(!/apiKey\.substring\(0, 10\)/.test(geminiSrc), 'no API key prefix in logs');
        assert.ok(!/console\.log\('Saved conversation turn:'/.test(geminiSrc), 'transcript turn logging gated');
        assert.ok(/audioStreamEnd: true/.test(geminiSrc), 'push-to-talk end signal handled in main');

        const telemetrySrc = fs.readFileSync(path.join(root, 'src/utils/telemetry.js'), 'utf8');
        assert.ok(!/telemetry_baseline\.json/.test(telemetrySrc), 'telemetry no longer writes to the repo root');
        assert.ok(/telemetry\.json/.test(telemetrySrc), 'telemetry writes to userData');
    });

    console.log('\n=== Audit fixes: renderer (items 15, 16) ===');

    await test('renderer: audio modes capture only the chosen source; Space release sends audioStreamEnd (items 15, 16)', async () => {
        const docListeners = {};
        const winListeners = {};
        const calls = { display: [], mic: [], endStream: 0, triggerPending: 0 };
        const fakeDoc = {
            readyState: 'complete',
            activeElement: null,
            documentElement: { style: { setProperty: () => {} } },
            querySelector: () => null,
            createElement: () => ({}),
            addEventListener: (type, fn) => {
                (docListeners[type] = docListeners[type] || []).push(fn);
            },
            removeEventListener: () => {},
        };
        const makeStream = hasAudio => ({
            getVideoTracks: () => [{ getSettings: () => ({}) }],
            getAudioTracks: () => (hasAudio ? [{}] : []),
            getTracks: () => [],
        });
        let currentAudioMode = 'mic_only';
        const fakeWin = {
            electronAPI: {
                isLinux: false,
                isMacOS: false,
                getAppVersion: async () => '0.7.0',
                startMacOSAudio: async () => ({ success: true }),
                stopMacOSAudio: async () => ({ success: true }),
                endAudioStream: async () => {
                    calls.endStream++;
                    return { success: true };
                },
                triggerPendingResponse: async () => {
                    calls.triggerPending++;
                    return { success: true };
                },
                on: () => {},
                removeListener: () => {},
                removeAllListeners: () => {},
                storage: {
                    getPreferences: async () => ({ success: true, data: { audioMode: currentAudioMode, customPrompt: '' } }),
                    getConfig: async () => ({ success: true, data: {} }),
                    getKeybinds: async () => ({ success: true, data: null }),
                    getApiKey: async () => ({ success: true, data: 'k' }),
                    getGroqApiKey: async () => ({ success: true, data: 'g' }),
                    updatePreference: async () => ({ success: true }),
                },
            },
            addEventListener: (type, fn) => {
                (winListeners[type] = winListeners[type] || []).push(fn);
            },
            removeEventListener: () => {},
        };
        const fakeNavigator = {
            mediaDevices: {
                getDisplayMedia: async constraints => {
                    calls.display.push(constraints);
                    return makeStream(Boolean(constraints.audio));
                },
                getUserMedia: async constraints => {
                    calls.mic.push(constraints);
                    return { getTracks: () => [] };
                },
            },
        };
        class FakeAudioContext {
            constructor() {
                this.destination = {};
            }
            createMediaStreamSource() {
                return { connect: () => {} };
            }
            createScriptProcessor() {
                return { connect: () => {}, disconnect: () => {} };
            }
            createGain() {
                return { gain: { value: 0 }, connect: () => {} };
            }
            close() {
                return Promise.resolve();
            }
        }

        const originalWindow = global.window;
        const originalDocument = global.document;
        const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
        global.window = fakeWin;
        global.document = fakeDoc;
        Object.defineProperty(globalThis, 'navigator', { value: fakeNavigator, configurable: true, writable: true });
        global.AudioContext = FakeAudioContext;

        try {
            const rendererPath = require.resolve('./src/utils/renderer');
            delete require.cache[rendererPath];
            const renderer = require('./src/utils/renderer');

            // mic_only: no system audio requested, microphone opened
            currentAudioMode = 'mic_only';
            calls.display.length = 0;
            calls.mic.length = 0;
            assert.strictEqual(await renderer.cheatingDaddy.startCapture(5, 'medium'), true);
            assert.strictEqual(calls.display.length, 1, 'screen capture requested');
            assert.strictEqual(calls.display[0].audio, false, 'mic-only must not request system audio');
            assert.strictEqual(calls.mic.length, 1, 'mic-only opens the microphone');
            renderer.cheatingDaddy.stopCapture();

            // speaker_only: system audio requested, microphone never opened
            currentAudioMode = 'speaker_only';
            calls.display.length = 0;
            calls.mic.length = 0;
            assert.strictEqual(await renderer.cheatingDaddy.startCapture(5, 'medium'), true);
            assert.ok(calls.display[0].audio, 'speaker-only requests system audio');
            assert.strictEqual(calls.mic.length, 0, 'speaker-only does not open the microphone');
            renderer.cheatingDaddy.stopCapture();

            // both: both sources started as separate inputs
            currentAudioMode = 'both';
            calls.display.length = 0;
            calls.mic.length = 0;
            assert.strictEqual(await renderer.cheatingDaddy.startCapture(5, 'medium'), true);
            assert.ok(calls.display[0].audio, 'both requests system audio');
            assert.strictEqual(calls.mic.length, 1, 'both opens the microphone');

            // Space release sends end-of-audio before requesting a pending response
            const keydown = docListeners.keydown && docListeners.keydown[0];
            const keyup = docListeners.keyup && docListeners.keyup[0];
            assert.ok(keydown && keyup, 'space handlers registered');
            keydown({ code: 'Space', repeat: false, target: null, composedPath: () => [] });
            keyup({ code: 'Space', target: null, composedPath: () => [] });
            await waitFor(() => calls.triggerPending > 0, 1000, 'triggerPendingResponse after Space release');
            assert.strictEqual(calls.endStream, 1, 'endAudioStream called on release');
            renderer.cheatingDaddy.stopCapture();
        } finally {
            global.window = originalWindow;
            global.document = originalDocument;
            if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
            else delete globalThis.navigator;
        }
    });

    // -----------------------------------------------------------------------
    console.log(`\n=== AUDIT FIX TESTS: ${passed} passed, ${failed} failed ===`);
    try {
        fs.rmSync(TMP_HOME, { recursive: true, force: true });
    } catch (_) {
        /* best effort */
    }
    process.exit(failed === 0 ? 0 : 1);
})().catch(err => {
    console.error('FATAL:', err);
    process.exit(1);
});
