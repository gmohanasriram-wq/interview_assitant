// Deterministic mocked Electron test: run via `npm run test:electron`.
// Isolate all user data/keys in a throwaway temp home so real config is never touched.
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'meetpilot-electron-test-'));
process.env.USERPROFILE = tmpHome;
process.env.HOME = tmpHome;
process.env.APPDATA = tmpHome;
// Keep the stalled-request timeout test fast; gemini.js reads this when it is required below.
process.env.MEETPILOT_GROQ_IDLE_TIMEOUT_MS = '400';

const { app, BrowserWindow } = require('electron');
app.setPath('userData', path.join(tmpHome, 'userData'));

app.whenReady().then(async () => {
    console.log('[TIMEOUT_TEST] Initializing test window...');
    const win = new BrowserWindow({
        show: false,
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true
        }
    });

    const storage = require('./src/storage');

    // Hermetic run: seed dummy keys into the isolated temp home and mock the Gemini SDK so
    // the fallback path is exercised without any real API key or network access.
    storage.setApiKey('test-gemini-key');
    storage.setGroqApiKey('test-groq-key');
    const genai = require('@google/genai');
    genai.GoogleGenAI = class MockGoogleGenAI {
        constructor() {
            this.models = {
                generateContentStream: async () =>
                    (async function* () {
                        yield { text: 'Mocked Gemini fallback answer.' };
                    })(),
            };
        }
    };

    const { initializeNewSession, generateAnswer, getCurrentSessionData } = require('./src/utils/gemini');
    const { getTelemetry } = require('./src/utils/telemetry');

    // Minimal successful Groq SSE stream for the queue-release test (no network).
    const mockGroqSuccess = text => async () => ({
        ok: true,
        status: 200,
        statusText: 'OK',
        headers: new Map(),
        body: {
            getReader: () => {
                let sent = false;
                return {
                    read: async () => {
                        if (sent) return { done: true, value: undefined };
                        sent = true;
                        const payload =
                            `data: ${JSON.stringify({ choices: [{ delta: { content: text } }] })}\n\n` +
                            'data: [DONE]\n\n';
                        return { done: false, value: Buffer.from(payload, 'utf8') };
                    },
                };
            },
        },
    });

    const testResults = {
        timestamp: new Date().toISOString(),
        timeoutDurationMs: null,
        fallbackLatencyMs: null,
        totalElapsedMs: null,
        tests: {}
    };

    const rendererMessages = [];
    const origSend = win.webContents.send.bind(win.webContents);
    win.webContents.send = (channel, ...args) => {
        rendererMessages.push({ channel, args, timestamp: Date.now() });
        return origSend(channel, ...args);
    };

    const originalFetch = global.fetch;

    try {
        // ========================================================
        // TEST 1: GROQ HANGING REQUEST (NEVER RESOLVES) -> TIMEOUT TEST
        // ========================================================
        console.log('\n--- TEST 1: Simulating Hanging Groq Connection (idle timeout) ---');
        initializeNewSession();
        rendererMessages.length = 0;

        let abortSignalFired = false;
        let abortTime = null;
        const test1Start = Date.now();

        global.fetch = (url, options) => {
            if (typeof url === 'string' && url.includes('api.groq.com')) {
                console.log('[MOCK] Intercepting Groq fetch -> Stalling request indefinitely...');
                return new Promise((resolve, reject) => {
                    if (options?.signal) {
                        options.signal.addEventListener('abort', () => {
                            abortSignalFired = true;
                            abortTime = Date.now();
                            const elapsed = abortTime - test1Start;
                            console.log(`[MOCK] AbortSignal fired after ${elapsed}ms! Reason:`, options.signal.reason?.message || options.signal.reason);
                            const err = new Error('The operation was aborted due to timeout');
                            err.name = 'TimeoutError';
                            reject(err);
                        });
                    }
                });
            }
            return originalFetch(url, options);
        };

        const test1Prompt = 'What is a race condition in multi-threaded programming? Answer in one short sentence.';
        let test1Success = false;
        let test1Error = null;

        try {
            await generateAnswer(test1Prompt);
            test1Success = true;
        } catch (err) {
            test1Error = err.message;
        }

        const test1End = Date.now();
        const timeoutDuration = abortTime ? abortTime - test1Start : null;
        const totalDuration = test1End - test1Start;
        const fallbackLatency = abortTime ? test1End - abortTime : null;

        testResults.timeoutDurationMs = timeoutDuration;
        testResults.fallbackLatencyMs = fallbackLatency;
        testResults.totalElapsedMs = totalDuration;

        const session1 = getCurrentSessionData();
        const telemetry1 = getTelemetry().getBaselineReportData();
        const lastGroq = telemetry1.requests.filter(r => r.type === 'groq').pop();
        const lastGemini = telemetry1.requests.filter(r => r.type === 'gemini_fallback').pop();
        const uiUpdates1 = rendererMessages.filter(m => m.channel === 'new-response' || m.channel === 'update-response');

        testResults.tests.stalled_request_timeout = {
            classification: 'AUTOMATED',
            success: test1Success,
            error: test1Error,
            abortSignalFired,
            timeoutDurationMs: timeoutDuration,
            fallbackLatencyMs: fallbackLatency,
            totalDurationMs: totalDuration,
            groqFailedRecorded: lastGroq ? lastGroq.success === false : false,
            geminiSuccessRecorded: lastGemini ? lastGemini.success === true : false,
            geminiModel: lastGemini?.model,
            uiUpdatesCount: uiUpdates1.length,
            finalUiAnswer: uiUpdates1.length > 0 ? uiUpdates1[uiUpdates1.length - 1].args[0] : null,
            historyLength: session1?.history?.length || 0,
            userMessageRecordedOnce: session1?.history?.length === 1 && session1.history[0].transcription === test1Prompt
        };

        console.log('[TEST 1 RESULTS]', JSON.stringify(testResults.tests.stalled_request_timeout, null, 2));

        // ========================================================
        // TEST 2: FIFO QUEUE RELEASE VERIFICATION
        // ========================================================
        console.log('\n--- TEST 2: Verifying FIFO Queue Released After Timeout ---');
        // Immediately dispatch another call without stall to ensure queue is not stuck.
        // Mock a fast, successful Groq stream so the test never touches the network.
        global.fetch = mockGroqSuccess('Mocked Groq queue-release answer.');
        rendererMessages.length = 0;

        const test2Start = Date.now();
        let test2Success = false;
        let test2Error = null;

        try {
            await generateAnswer('What is a deadlock? Answer in one sentence.');
            test2Success = true;
        } catch (err) {
            test2Error = err.message;
        }

        const test2Duration = Date.now() - test2Start;
        const session2 = getCurrentSessionData();

        testResults.tests.fifo_queue_release = {
            classification: 'AUTOMATED',
            success: test2Success,
            error: test2Error,
            durationMs: test2Duration,
            queueUnblocked: test2Success && test2Duration < 5000,
            totalSessionHistoryLength: session2?.history?.length || 0
        };
        console.log('[TEST 2 RESULTS]', testResults.tests.fifo_queue_release);

        // ========================================================
        // TEST 3: REGRESSION TEST - GROQ 404
        // ========================================================
        console.log('\n--- TEST 3: Regression Test - Groq 404 ---');
        global.fetch = async (url, options) => {
            if (typeof url === 'string' && url.includes('api.groq.com')) {
                return {
                    ok: false,
                    status: 404,
                    statusText: 'Not Found',
                    headers: new Map(),
                    text: async () => JSON.stringify({ error: { message: 'Model not found' } })
                };
            }
            return originalFetch(url, options);
        };

        let test3Success = false;
        try {
            await generateAnswer('Test 404 prompt');
            test3Success = true;
        } catch (e) { }
        testResults.tests.regression_404 = { classification: 'AUTOMATED', pass: test3Success };
        console.log('[TEST 3 RESULTS]', testResults.tests.regression_404);

        // ========================================================
        // TEST 4: REGRESSION TEST - GROQ 429
        // ========================================================
        console.log('\n--- TEST 4: Regression Test - Groq 429 ---');
        global.fetch = async (url, options) => {
            if (typeof url === 'string' && url.includes('api.groq.com')) {
                return {
                    ok: false,
                    status: 429,
                    statusText: 'Too Many Requests',
                    headers: new Map(),
                    text: async () => JSON.stringify({ error: { message: 'Rate limit exceeded' } })
                };
            }
            return originalFetch(url, options);
        };

        let test4Success = false;
        try {
            await generateAnswer('Test 429 prompt');
            test4Success = true;
        } catch (e) { }
        testResults.tests.regression_429 = { classification: 'AUTOMATED', pass: test4Success };
        console.log('[TEST 4 RESULTS]', testResults.tests.regression_429);

        // ========================================================
        // TEST 5: REGRESSION TEST - NETWORK FAILURE
        // ========================================================
        console.log('\n--- TEST 5: Regression Test - Network Connection Failure ---');
        global.fetch = async (url, options) => {
            if (typeof url === 'string' && url.includes('api.groq.com')) {
                throw new TypeError('fetch failed: connect ECONNREFUSED');
            }
            return originalFetch(url, options);
        };

        let test5Success = false;
        try {
            await generateAnswer('Test network prompt');
            test5Success = true;
        } catch (e) { }
        testResults.tests.regression_network = { classification: 'AUTOMATED', pass: test5Success };
        console.log('[TEST 5 RESULTS]', testResults.tests.regression_network);

        // Restore fetch
        global.fetch = originalFetch;

        const resultsDir = path.join(__dirname, 'test-results');
        fs.mkdirSync(resultsDir, { recursive: true });
        fs.writeFileSync(path.join(resultsDir, 'phase3a1a_test_results.json'), JSON.stringify(testResults, null, 2));
        console.log('\n[TIMEOUT_TEST] All verification tests complete. Output saved to test-results/phase3a1a_test_results.json');

        const failed = Object.entries(testResults.tests).filter(([, t]) => {
            if (typeof t.pass === 'boolean') return !t.pass;
            if (typeof t.success === 'boolean') {
                if (t.success !== true) return true;
                if (typeof t.queueUnblocked === 'boolean' && t.queueUnblocked !== true) return true;
                return false;
            }
            return false;
        }).length;
        console.log(`[TIMEOUT_TEST] Failed checks: ${failed}`);
        app.exit(failed > 0 ? 1 : 0);
    } catch (fatalErr) {
        console.error('[TIMEOUT_TEST] Fatal test error:', fatalErr);
        global.fetch = originalFetch;
        app.exit(1);
    }
});

