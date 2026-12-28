// Deterministic Electron test: run via `npm run test:electron`.
// Isolate all user data/keys in a throwaway temp home so real config is never touched.
const fs = require('fs');
const os = require('os');
const path = require('path');

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'meetpilot-electron-test-'));
process.env.USERPROFILE = tmpHome;
process.env.HOME = tmpHome;
process.env.APPDATA = tmpHome;

const { app, BrowserWindow } = require('electron');
app.setPath('userData', path.join(tmpHome, 'userData'));

app.whenReady().then(async () => {
    console.log('[VERIFY_3A1B] Initializing verification window...');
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

    const { initializeNewSession, generateAnswer } = require('./src/utils/gemini');

    const originalFetch = global.fetch;

    try {
        console.log('[VERIFY_3A1B] Checking getModelForToday():', storage.getModelForToday());
        if (storage.getModelForToday() !== 'openai/gpt-oss-120b') {
            throw new Error(`Expected openai/gpt-oss-120b but got ${storage.getModelForToday()}`);
        }

        // Test 1: Direct Groq failure falls back directly to Gemini
        console.log('\n--- VERIFY TEST 1: Direct Groq Failure -> Gemini Fallback ---');
        initializeNewSession();
        global.fetch = async (url, options) => {
            if (typeof url === 'string' && url.includes('api.groq.com')) {
                return {
                    ok: false,
                    status: 500,
                    statusText: 'Internal Server Error',
                    headers: new Map(),
                    text: async () => JSON.stringify({ error: { message: 'Simulated 500' } })
                };
            }
            return originalFetch(url, options);
        };

        let t1Success = false;
        try {
            await generateAnswer('Test fallback verification after Kimi removal.');
            t1Success = true;
        } catch (e) {
            console.error('Fallback failed:', e);
        }

        console.log('[VERIFY TEST 1 RESULT] Fallback Success:', t1Success);
        if (!t1Success) throw new Error('Direct fallback to Gemini failed');

        // Test 2: Verify idle-timeout implementation on Groq fetch
        console.log('\n--- VERIFY TEST 2: Verify configurable idle timeout on Groq fetch ---');
        const geminiSrc = fs.readFileSync(path.join(__dirname, 'src/utils/gemini.js'), 'utf8');
        const idleTimeoutPresent = geminiSrc.includes('MEETPILOT_GROQ_IDLE_TIMEOUT_MS');
        const oldFixedTimeoutPresent = geminiSrc.includes('AbortSignal.timeout(10000)');
        console.log('[VERIFY TEST 2 RESULT] Idle timeout present:', idleTimeoutPresent, '| Old fixed timeout present:', oldFixedTimeoutPresent);
        if (!idleTimeoutPresent) throw new Error('MEETPILOT_GROQ_IDLE_TIMEOUT_MS idle-timeout implementation is missing');
        if (oldFixedTimeoutPresent) throw new Error('Old fixed AbortSignal.timeout(10000) should have been replaced by the idle-timeout implementation');

        global.fetch = originalFetch;
        console.log('\n[VERIFY_3A1B] All Phase 3A-1B verifications PASSED.');
        app.exit(0);
    } catch (err) {
        console.error('[VERIFY_3A1B] Verification failed:', err);
        global.fetch = originalFetch;
        app.exit(1);
    }
});

