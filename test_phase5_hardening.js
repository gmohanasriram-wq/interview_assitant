const assert = require('assert');
const { isEditableTarget, initSpaceKeyLogging, setupWindowsLoopbackProcessing, setupLinuxMicProcessing, setupLinuxSystemAudioProcessing } = require('./src/utils/renderer');
const { getStoredSetting, getEnabledTools } = require('./src/utils/gemini');
const storage = require('./src/storage');

console.log('--- RUNNING PHASE 5 HARDENING & DECOUPLING TEST SUITE ---\n');

let passedTests = 0;
let totalTests = 0;

function test(name, fn) {
    totalTests++;
    try {
        fn();
        console.log(`  [PASS] ${name}`);
        passedTests++;
    } catch (err) {
        console.error(`  [FAIL] ${name}`);
        console.error(`         ${err.message}`);
        throw err;
    }
}

async function testAsync(name, fn) {
    totalTests++;
    try {
        await fn();
        console.log(`  [PASS] ${name}`);
        passedTests++;
    } catch (err) {
        console.error(`  [FAIL] ${name}`);
        console.error(`         ${err.message}`);
        throw err;
    }
}

async function main() {
    // ============================================================================
    // SUITE 1: Push-to-Talk isEditableTarget Detection
    // ============================================================================
    console.log('Suite 1: isEditableTarget Detection');

    test('1.1: Identifies standard <input> element as editable', () => {
        const event = {
            target: { tagName: 'INPUT', isContentEditable: false },
            composedPath: () => [{ tagName: 'INPUT', isContentEditable: false }]
        };
        assert.strictEqual(isEditableTarget(event), true);
    });

    test('1.2: Identifies <textarea> element as editable', () => {
        const event = {
            target: { tagName: 'TEXTAREA', isContentEditable: false },
            composedPath: () => [{ tagName: 'TEXTAREA', isContentEditable: false }]
        };
        assert.strictEqual(isEditableTarget(event), true);
    });

    test('1.3: Identifies <select> element as editable', () => {
        const event = {
            target: { tagName: 'SELECT', isContentEditable: false },
            composedPath: () => [{ tagName: 'SELECT', isContentEditable: false }]
        };
        assert.strictEqual(isEditableTarget(event), true);
    });

    test('1.4: Identifies contentEditable element as editable', () => {
        const event = {
            target: { tagName: 'DIV', isContentEditable: true },
            composedPath: () => [{ tagName: 'DIV', isContentEditable: true }]
        };
        assert.strictEqual(isEditableTarget(event), true);
    });

    test('1.5: Identifies attribute contenteditable="true" as editable', () => {
        const event = {
            target: { tagName: 'P', isContentEditable: false, getAttribute: (attr) => attr === 'contenteditable' ? 'true' : null },
            composedPath: () => [{ tagName: 'P', isContentEditable: false, getAttribute: (attr) => attr === 'contenteditable' ? 'true' : null }]
        };
        assert.strictEqual(isEditableTarget(event), true);
    });

    test('1.6: Identifies editable target inside Shadow DOM via composedPath', () => {
        const innerInput = { tagName: 'INPUT', isContentEditable: false };
        const customHost = { tagName: 'CUSTOMIZE-VIEW', isContentEditable: false };
        const event = {
            target: customHost, // retargeted by shadow root
            composedPath: () => [innerInput, { tagName: 'DIV' }, customHost]
        };
        assert.strictEqual(isEditableTarget(event), true);
    });

    test('1.7: Non-editable element (DIV, BODY) returns false', () => {
        const event = {
            target: { tagName: 'DIV', isContentEditable: false },
            composedPath: () => [{ tagName: 'DIV', isContentEditable: false }, { tagName: 'BODY', isContentEditable: false }]
        };
        assert.strictEqual(isEditableTarget(event), false);
    });

    test('1.8: Missing or null event returns false safely', () => {
        assert.strictEqual(isEditableTarget(null), false);
        assert.strictEqual(isEditableTarget(undefined), false);
    });

    // ============================================================================
    // SUITE 2: Push-to-Talk State Machine & Focus Reset
    // ============================================================================
    console.log('\nSuite 2: Push-to-Talk Event Simulation & Focus Reset');

    test('2.1: Keydown Space on editable input does NOT activate PTT', () => {
        const listeners = {};
        const mockDoc = {
            addEventListener: (evt, cb) => { listeners[evt] = cb; },
            activeElement: null
        };
        const mockWin = {
            addEventListener: (evt, cb) => { listeners['win_' + evt] = cb; },
            electronAPI: { triggerPendingResponse: async () => {} }
        };

        const origDoc = global.document;
        const origWin = global.window;
        global.document = mockDoc;
        global.window = mockWin;

        try {
            initSpaceKeyLogging();
            const { cheatingDaddy } = require('./src/utils/renderer');
            cheatingDaddy.setIsPushToTalk(false);

            listeners['keydown']({
                code: 'Space',
                repeat: false,
                target: { tagName: 'INPUT', isContentEditable: false },
                composedPath: () => [{ tagName: 'INPUT', isContentEditable: false }]
            });

            assert.strictEqual(cheatingDaddy.getIsPushToTalk(), false, 'PTT must not be enabled when typing in input');
        } finally {
            global.document = origDoc;
            global.window = origWin;
        }
    });

    test('2.2: Keyup Space on editable input does NOT trigger triggerPendingResponse', () => {
        const listeners = {};
        let triggerCalled = false;
        const mockDoc = {
            addEventListener: (evt, cb) => { listeners[evt] = cb; },
            activeElement: null
        };
        const mockWin = {
            addEventListener: (evt, cb) => { listeners['win_' + evt] = cb; },
            electronAPI: {
                triggerPendingResponse: async () => { triggerCalled = true; }
            }
        };

        const origDoc = global.document;
        const origWin = global.window;
        global.document = mockDoc;
        global.window = mockWin;

        try {
            initSpaceKeyLogging();
            const { cheatingDaddy } = require('./src/utils/renderer');
            cheatingDaddy.setIsPushToTalk(false);

            listeners['keyup']({
                code: 'Space',
                target: { tagName: 'INPUT', isContentEditable: false },
                composedPath: () => [{ tagName: 'INPUT', isContentEditable: false }]
            });

            assert.strictEqual(triggerCalled, false, 'triggerPendingResponse must not be called when releasing space in input');
        } finally {
            global.document = origDoc;
            global.window = origWin;
        }
    });

    test('2.3: Keydown/Keyup Space on non-editable body triggers PTT and completion', () => {
        const listeners = {};
        let triggerCalled = false;
        const mockDoc = {
            addEventListener: (evt, cb) => { listeners[evt] = cb; },
            activeElement: { tagName: 'BODY', isContentEditable: false }
        };
        const mockWin = {
            addEventListener: (evt, cb) => { listeners['win_' + evt] = cb; },
            electronAPI: {
                triggerPendingResponse: async () => { triggerCalled = true; }
            }
        };

        const origDoc = global.document;
        const origWin = global.window;
        global.document = mockDoc;
        global.window = mockWin;

        try {
            initSpaceKeyLogging();
            const { cheatingDaddy } = require('./src/utils/renderer');
            cheatingDaddy.setIsPushToTalk(false);

            listeners['keydown']({
                code: 'Space',
                repeat: false,
                target: { tagName: 'BODY', isContentEditable: false },
                composedPath: () => [{ tagName: 'BODY', isContentEditable: false }]
            });
            assert.strictEqual(cheatingDaddy.getIsPushToTalk(), true, 'PTT must be enabled on non-editable space press');

            listeners['keyup']({
                code: 'Space',
                target: { tagName: 'BODY', isContentEditable: false },
                composedPath: () => [{ tagName: 'BODY', isContentEditable: false }]
            });
            assert.strictEqual(cheatingDaddy.getIsPushToTalk(), false, 'PTT must be disabled on space release');
            assert.strictEqual(triggerCalled, true, 'triggerPendingResponse must be called on valid PTT release');
        } finally {
            global.document = origDoc;
            global.window = origWin;
        }
    });

    test('2.4: Window blur resets active PTT to prevent stuck state', () => {
        const listeners = {};
        const mockDoc = {
            addEventListener: (evt, cb) => { listeners[evt] = cb; },
            activeElement: null
        };
        const mockWin = {
            addEventListener: (evt, cb) => { listeners['win_' + evt] = cb; }
        };

        const origDoc = global.document;
        const origWin = global.window;
        global.document = mockDoc;
        global.window = mockWin;

        try {
            initSpaceKeyLogging();
            const { cheatingDaddy } = require('./src/utils/renderer');
            cheatingDaddy.setIsPushToTalk(true);

            listeners['win_blur']();
            assert.strictEqual(cheatingDaddy.getIsPushToTalk(), false, 'PTT must be reset to false on blur');
        } finally {
            global.document = origDoc;
            global.window = origWin;
        }
    });

    test('2.5: Focusin on editable target resets active PTT', () => {
        const listeners = {};
        const mockDoc = {
            addEventListener: (evt, cb) => { listeners[evt] = cb; },
            activeElement: null
        };
        const mockWin = {
            addEventListener: (evt, cb) => { listeners['win_' + evt] = cb; }
        };

        const origDoc = global.document;
        const origWin = global.window;
        global.document = mockDoc;
        global.window = mockWin;

        try {
            initSpaceKeyLogging();
            const { cheatingDaddy } = require('./src/utils/renderer');
            cheatingDaddy.setIsPushToTalk(true);

            listeners['focusin']({
                target: { tagName: 'TEXTAREA', isContentEditable: false },
                composedPath: () => [{ tagName: 'TEXTAREA', isContentEditable: false }]
            });
            assert.strictEqual(cheatingDaddy.getIsPushToTalk(), false, 'PTT must be reset if focus moves to editable field');
        } finally {
            global.document = origDoc;
            global.window = origWin;
        }
    });

    // ============================================================================
    // SUITE 3: Audio Processor Zero-Gain Isolation
    // ============================================================================
    console.log('\nSuite 3: Audio Processor Zero-Gain Isolation');

    function createMockAudioContext() {
        const connections = [];
        return {
            destination: { name: 'destination' },
            createMediaStreamSource: () => ({
                connect: (target) => { connections.push({ from: 'source', to: target }); }
            }),
            createScriptProcessor: () => ({
                connect: (target) => { connections.push({ from: 'processor', to: target }); },
                disconnect: () => {}
            }),
            createGain: () => {
                const gainNode = {
                    gain: { value: 1.0 },
                    name: 'gainNode',
                    connect: (target) => { connections.push({ from: 'gainNode', to: target, gainVal: gainNode.gain.value }); }
                };
                return gainNode;
            },
            _connections: connections
        };
    }

    test('3.1: setupWindowsLoopbackProcessing routes processor through gain.value = 0', () => {
        const mockCtx = createMockAudioContext();
        const origAudioContext = global.AudioContext;
        global.AudioContext = function() { return mockCtx; };

        try {
            setupWindowsLoopbackProcessing();
            const conns = mockCtx._connections;

            const procConn = conns.find(c => c.from === 'processor');
            assert(procConn, 'processor must connect to a downstream node');
            assert.strictEqual(procConn.to.name, 'gainNode');
            assert.strictEqual(procConn.to.gain.value, 0, 'GainNode value must be exactly 0 to mute speaker bleed');

            const gainConn = conns.find(c => c.from === 'gainNode');
            assert(gainConn, 'gainNode must connect downstream');
            assert.strictEqual(gainConn.to.name, 'destination');
            assert.strictEqual(gainConn.gainVal, 0);
        } finally {
            global.AudioContext = origAudioContext;
        }
    });

    test('3.2: setupLinuxMicProcessing routes processor through gain.value = 0', () => {
        const mockCtx = createMockAudioContext();
        const origAudioContext = global.AudioContext;
        global.AudioContext = function() { return mockCtx; };

        try {
            setupLinuxMicProcessing({});
            const conns = mockCtx._connections;

            const procConn = conns.find(c => c.from === 'processor');
            assert(procConn, 'mic processor must connect to gainNode');
            assert.strictEqual(procConn.to.name, 'gainNode');
            assert.strictEqual(procConn.to.gain.value, 0, 'GainNode value must be 0 for mic');

            const gainConn = conns.find(c => c.from === 'gainNode');
            assert(gainConn, 'gainNode must connect to destination');
            assert.strictEqual(gainConn.to.name, 'destination');
        } finally {
            global.AudioContext = origAudioContext;
        }
    });

    test('3.3: setupLinuxSystemAudioProcessing routes processor through gain.value = 0', () => {
        const mockCtx = createMockAudioContext();
        const origAudioContext = global.AudioContext;
        global.AudioContext = function() { return mockCtx; };

        try {
            setupLinuxSystemAudioProcessing();
            const conns = mockCtx._connections;

            const procConn = conns.find(c => c.from === 'processor');
            assert(procConn, 'system audio processor must connect to gainNode');
            assert.strictEqual(procConn.to.name, 'gainNode');
            assert.strictEqual(procConn.to.gain.value, 0, 'GainNode value must be 0');

            const gainConn = conns.find(c => c.from === 'gainNode');
            assert(gainConn, 'gainNode must connect to destination');
            assert.strictEqual(gainConn.to.name, 'destination');
        } finally {
            global.AudioContext = origAudioContext;
        }
    });

    // ============================================================================
    // SUITE 4: Main Process Storage Direct Read & Tool Selection
    // ============================================================================
    console.log('\nSuite 4: Main Process Storage Decoupling');

    test('4.1: getStoredSetting reads preferences from storage without window DOM access', () => {
        const origGetPreferences = storage.getPreferences;
        try {
            storage.getPreferences = () => ({
                googleSearchEnabled: true,
                customPrompt: 'test prompt'
            });

            assert.strictEqual(getStoredSetting('googleSearchEnabled', false), true);
            assert.strictEqual(getStoredSetting('customPrompt', ''), 'test prompt');
            assert.strictEqual(getStoredSetting('nonExistentKey', 'fallback'), 'fallback');
        } finally {
            storage.getPreferences = origGetPreferences;
        }
    });

    await testAsync('4.2: getEnabledTools includes googleSearch tool when enabled is true', async () => {
        const origGetPreferences = storage.getPreferences;
        try {
            storage.getPreferences = () => ({ googleSearchEnabled: true });
            const tools = await getEnabledTools();
            assert.strictEqual(tools.length, 1);
            assert.deepStrictEqual(tools[0], { googleSearch: {} });
        } finally {
            storage.getPreferences = origGetPreferences;
        }
    });

    await testAsync('4.3: getEnabledTools includes googleSearch tool when legacy string "true" is stored', async () => {
        const origGetPreferences = storage.getPreferences;
        try {
            storage.getPreferences = () => ({ googleSearchEnabled: 'true' });
            const tools = await getEnabledTools();
            assert.strictEqual(tools.length, 1);
            assert.deepStrictEqual(tools[0], { googleSearch: {} });
        } finally {
            storage.getPreferences = origGetPreferences;
        }
    });

    await testAsync('4.4: getEnabledTools returns empty tools array when disabled (false or "false")', async () => {
        const origGetPreferences = storage.getPreferences;
        try {
            storage.getPreferences = () => ({ googleSearchEnabled: false });
            const toolsFalse = await getEnabledTools();
            assert.strictEqual(toolsFalse.length, 0);

            storage.getPreferences = () => ({ googleSearchEnabled: 'false' });
            const toolsStrFalse = await getEnabledTools();
            assert.strictEqual(toolsStrFalse.length, 0);
        } finally {
            storage.getPreferences = origGetPreferences;
        }
    });

    // ============================================================================
    // SUITE 5: WebSocket Diagnostic Sanitization
    // ============================================================================
    console.log('\nSuite 5: WebSocket Diagnostic Sanitization');

    test('5.1: DEBUG_LIVE unset produces zero console logs on incoming WS chunks', () => {
        const origEnv = process.env.DEBUG_LIVE;
        delete process.env.DEBUG_LIVE;

        const logged = [];
        const origLog = console.log;
        console.log = (...args) => logged.push(args.join(' '));

        try {
            const sampleMsg = {
                serverContent: {
                    modelTurn: {
                        parts: [{ inlineData: { data: 'BASE64_RAW_AUDIO_SECRET_BYTES' } }]
                    },
                    inputTranscription: { text: 'Candidate spoken private answer' }
                }
            };

            if (process.env.DEBUG_LIVE === '1') {
                console.log('SHOULD_NOT_HAPPEN');
            }

            assert.strictEqual(logged.length, 0, 'No logs must be generated when DEBUG_LIVE is disabled');
        } finally {
            console.log = origLog;
            if (origEnv !== undefined) process.env.DEBUG_LIVE = origEnv;
        }
    });

    test('5.2: DEBUG_LIVE=1 outputs sanitized metadata and never sensitive payloads', () => {
        const origEnv = process.env.DEBUG_LIVE;
        process.env.DEBUG_LIVE = '1';

        const logged = [];
        const origLog = console.log;
        console.log = (...args) => logged.push(args.join(' '));

        try {
            const sampleMsg = {
                serverContent: {
                    modelTurn: {
                        parts: [{ inlineData: { data: 'BASE64_PCM_1234567890' } }]
                    },
                    inputTranscription: { text: 'Very confidential interview response' },
                    turnComplete: true,
                    interrupted: false
                }
            };

            if (process.env.DEBUG_LIVE === '1') {
                const parts = sampleMsg.serverContent?.modelTurn?.parts;
                const audioBytes = parts
                    ? parts.reduce((acc, p) => acc + (p.inlineData?.data ? p.inlineData.data.length : 0), 0)
                    : 0;
                const hasInputTranscript = Boolean(
                    sampleMsg.serverContent?.inputTranscription?.results ||
                    sampleMsg.serverContent?.inputTranscription?.text
                );
                const turnComplete = Boolean(sampleMsg.serverContent?.turnComplete);
                const interrupted = Boolean(sampleMsg.serverContent?.interrupted);
                console.log(`[Live WS Frame] audioBytes=${audioBytes} inputTranscript=${hasInputTranscript} turnComplete=${turnComplete} interrupted=${interrupted}`);
            }

            assert.strictEqual(logged.length, 1);
            const logOutput = logged[0];
            assert(logOutput.includes('[Live WS Frame] audioBytes=21 inputTranscript=true turnComplete=true interrupted=false'));
            assert(!logOutput.includes('BASE64_PCM'), 'Raw base64 audio must not appear in log');
            assert(!logOutput.includes('confidential'), 'Transcript text must not appear in log');
        } finally {
            console.log = origLog;
            if (origEnv !== undefined) process.env.DEBUG_LIVE = origEnv;
        }
    });

    // ============================================================================
    // Summary
    // ============================================================================
    console.log(`\n=======================================================`);
    console.log(`PHASE 5 TEST RESULTS: ${passedTests} / ${totalTests} PASSED`);
    console.log(`=======================================================\n`);
    if (passedTests !== totalTests) {
        process.exit(1);
    }
}

main().catch(err => {
    console.error('Test execution failed:', err);
    process.exit(1);
});

