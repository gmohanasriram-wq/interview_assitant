/**
 * Test suite for Phase 4.3: Live Pipeline Wiring & Telemetry.
 *
 * Validates:
 * 1. Question classification across categories.
 * 2. Strategy resolution from classification.
 * 3. Additive prompt composition preserving base prompt.
 * 4. Follow-up resolution with conversation history.
 * 5. Behavioral classification.
 * 6. Experience classification.
 * 7. Conceptual classification.
 * 8. System design classification.
 * 9. General classification.
 * 10. Groq and Gemini fallback prompt parity (exact same adaptive prompt shared).
 * 11. Structured classification telemetry (no sensitive context leaked).
 * 12. Latency micro-benchmark for classification + adaptive prompt composition.
 *
 * Runs with plain Node.js:
 *   node test_phase4_3_adaptive_pipeline.js
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const assert = require('assert');

// Isolate storage to temporary directory before requiring storage or gemini
const TMP_HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'meetpilot-phase43-test-'));
process.env.USERPROFILE = TMP_HOME;
process.env.HOME = TMP_HOME;

// Mock @google/genai to capture Gemini fallback parameters without network calls
const genai = require('@google/genai');
let geminiCapturedContents = null;

genai.GoogleGenAI = class MockGoogleGenAI {
    constructor(opts) {
        this.models = {
            generateContentStream: async (params) => {
                geminiCapturedContents = params.contents;
                return (async function* () {
                    yield { text: 'Mock Gemini fallback response' };
                })();
            }
        };
    }
};

const storage = require('./src/storage');
const {
    QUESTION_TYPES,
    classifyInterviewQuestion,
    ADAPTIVE_STRATEGIES,
    getAdaptiveStrategy,
    buildAdaptiveSystemPrompt,
} = require('./src/utils/prompts');

const gemini = require('./src/utils/gemini');

let passed = 0;
let failed = 0;

function runTest(suiteName, testName, testFn) {
    try {
        testFn();
        console.log(`  [PASS] ${testName}`);
        passed++;
    } catch (err) {
        console.error(`  [FAIL] ${testName} — ${err.message}`);
        failed++;
    }
}

async function runAsyncTest(suiteName, testName, testFn) {
    try {
        await testFn();
        console.log(`  [PASS] ${testName}`);
        passed++;
    } catch (err) {
        console.error(`  [FAIL] ${testName} — ${err.message}`);
        failed++;
    }
}

async function runAllTests() {
    console.log('\n=== TEST 1: CLASSIFICATION ===');
    runTest('Test 1', 'Coding question classifies as CODING', () => {
        const res = classifyInterviewQuestion('Implement an LRU cache in Python.');
        assert.strictEqual(res.type, QUESTION_TYPES.CODING);
    });

    console.log('\n=== TEST 2: STRATEGY RESOLUTION ===');
    runTest('Test 2', 'CODING resolves to ADAPTIVE_STRATEGIES.CODING', () => {
        const strategy = getAdaptiveStrategy(QUESTION_TYPES.CODING);
        assert.strictEqual(strategy.type, QUESTION_TYPES.CODING);
        assert.strictEqual(strategy, ADAPTIVE_STRATEGIES[QUESTION_TYPES.CODING]);
    });

    console.log('\n=== TEST 3: PROMPT COMPOSITION ===');
    runTest('Test 3', 'Synthetic base prompt preserves all sections and adds CODING strategy', () => {
        const basePrompt = 'BASE_SYSTEM_PROMPT\nCANDIDATE_CONTEXT\nOUTPUT_RULES';
        const strategy = getAdaptiveStrategy(QUESTION_TYPES.CODING);
        const composed = buildAdaptiveSystemPrompt(basePrompt, strategy);

        assert.ok(composed.includes('BASE_SYSTEM_PROMPT'), 'Base prompt must be preserved');
        assert.ok(composed.includes('CANDIDATE_CONTEXT'), 'Candidate context must be preserved');
        assert.ok(composed.includes('OUTPUT_RULES'), 'Output rules must be preserved');
        assert.ok(composed.includes(strategy.formatInstructions), 'Strategy instructions must be present');
        assert.strictEqual(composed, `${basePrompt}\n\n${strategy.formatInstructions}`);
    });

    console.log('\n=== TEST 4: FOLLOW-UP CONTEXT ===');
    runTest('Test 4', 'Follow-up question with history classifies as FOLLOW_UP', () => {
        const history = [
            { role: 'user', content: 'What caching layer do you recommend?' },
            { role: 'assistant', content: 'We use Redis as a caching layer in front of PostgreSQL.' },
        ];
        const res = classifyInterviewQuestion('Why Redis?', history);
        assert.strictEqual(res.type, QUESTION_TYPES.FOLLOW_UP);
        assert.strictEqual(res.isFollowUp, true);
    });

    console.log('\n=== TEST 5: BEHAVIORAL ===');
    runTest('Test 5', 'Behavioral conflict question classifies as BEHAVIORAL', () => {
        const res = classifyInterviewQuestion('Tell me about a time you handled a conflict.');
        assert.strictEqual(res.type, QUESTION_TYPES.BEHAVIORAL);
    });

    console.log('\n=== TEST 6: EXPERIENCE ===');
    runTest('Test 6', 'Personal tech choice question classifies as EXPERIENCE', () => {
        const res = classifyInterviewQuestion('Why did you choose PostgreSQL?');
        assert.strictEqual(res.type, QUESTION_TYPES.EXPERIENCE);
    });

    console.log('\n=== TEST 7: CONCEPTUAL ===');
    runTest('Test 7', 'Theoretical theorem question classifies as CONCEPTUAL', () => {
        const res = classifyInterviewQuestion('What is the CAP theorem?');
        assert.strictEqual(res.type, QUESTION_TYPES.CONCEPTUAL);
    });

    console.log('\n=== TEST 8: SYSTEM DESIGN ===');
    runTest('Test 8', 'Distributed architecture question classifies as SYSTEM_DESIGN', () => {
        const res = classifyInterviewQuestion('Design a scalable URL shortener.');
        assert.strictEqual(res.type, QUESTION_TYPES.SYSTEM_DESIGN);
    });

    console.log('\n=== TEST 9: GENERAL ===');
    runTest('Test 9', 'Audio check question classifies as GENERAL', () => {
        const res = classifyInterviewQuestion('Can you hear me?');
        assert.strictEqual(res.type, QUESTION_TYPES.GENERAL);
    });

    console.log('\n=== TEST 10: GROQ / GEMINI FALLBACK SHARED PROMPT PARITY ===');
    await runAsyncTest('Test 10', 'Groq primary and Gemini fallback receive the exact same adaptive prompt', async () => {
        let groqCapturedPrompt = null;
        let geminiCapturedPrompt = null;

        // Set dummy API keys in isolated test storage
        storage.setGroqApiKey('gsk-mock-key-for-test');
        storage.setApiKey('mock-gemini-api-key');

        // Initialize session to establish base prompt
        gemini.initializeNewSession('interview', 'Candidate has 7 years experience in distributed systems.');
        const originalFetch = global.fetch;

        // Mock fetch to simulate Groq failure and capture Groq's received system prompt
        global.fetch = async (url, options) => {
            if (typeof url === 'string' && url.includes('api.groq.com')) {
                const body = JSON.parse(options.body);
                groqCapturedPrompt = body.messages[0].content;
                // Simulate Groq HTTP 500 failure to trigger Gemini fallback
                return {
                    ok: false,
                    status: 500,
                    statusText: 'Internal Server Error',
                    headers: {
                        forEach: () => { }
                    },
                    text: async () => JSON.stringify({ error: { message: 'Simulated Groq 500' } })
                };
            }
            return originalFetch(url, options);
        };

        try {
            await gemini.executeGenerateAnswer('Implement an LRU cache in Python.');

            assert.ok(groqCapturedPrompt, 'Groq must have received a system prompt');
            assert.ok(geminiCapturedContents, 'Gemini fallback must have received contents');
            geminiCapturedPrompt = geminiCapturedContents[0]?.parts?.[0]?.text;
            assert.ok(geminiCapturedPrompt, 'Gemini fallback must have received a system prompt');

            // 1. Both must receive the exact same prompt string
            assert.strictEqual(
                groqCapturedPrompt,
                geminiCapturedPrompt,
                'Groq and Gemini fallback must receive identical adaptive prompts'
            );

            // 2. The prompt must contain the CODING adaptive strategy
            assert.ok(
                groqCapturedPrompt.includes('**RESPONSE STRUCTURE (CODING):**'),
                'Composed prompt must include the CODING response structure'
            );

            // 3. The prompt must contain candidate context from base prompt
            assert.ok(
                groqCapturedPrompt.includes('Candidate has 7 years experience in distributed systems.'),
                'Composed prompt must preserve candidate context'
            );
        } finally {
            global.fetch = originalFetch;
        }
    });

    console.log('\n=== TEST 11: TELEMETRY ===');
    runTest('Test 11', 'Classification telemetry contains metadata and no sensitive candidate context', () => {
        const telemetry = gemini.getLastClassificationTelemetry();
        assert.ok(telemetry, 'Telemetry must be recorded');
        assert.strictEqual(telemetry.questionType, QUESTION_TYPES.CODING);
        assert.strictEqual(typeof telemetry.confidence, 'number');
        assert.ok(Array.isArray(telemetry.matchedSignals));
        assert.strictEqual(typeof telemetry.isFollowUp, 'boolean');

        // Verify privacy guarantees: no sensitive candidate context or full prompt in telemetry
        const telemetryString = JSON.stringify(telemetry);
        assert.ok(!telemetryString.includes('distributed systems'), 'Must not leak candidate context');
        assert.ok(!telemetryString.includes('RESPONSE STRUCTURE'), 'Must not leak full system prompt');
        assert.ok(!telemetryString.includes('apiKey'), 'Must not leak API keys');
    });

    console.log('\n=== TEST 12: LATENCY MICRO-BENCHMARK ===');
    runTest('Test 12', 'Classification + strategy lookup + prompt composition latency < 0.1ms', () => {
        const basePrompt = 'You are an interview assistant.\nUser context: React and Node.js';
        const sampleQuestions = [
            'Implement an LRU cache in Python.',
            'Design WhatsApp.',
            'Tell me about a time you handled a conflict.',
            'Why did you choose PostgreSQL?',
            'What is the CAP theorem?',
            'Why?',
            'Can you hear me?',
        ];
        const history = [{ role: 'user', content: 'Tell me about DBs' }];

        const iterations = 5000;
        const start = process.hrtime.bigint();
        for (let i = 0; i < iterations; i++) {
            const q = sampleQuestions[i % sampleQuestions.length];
            const classification = classifyInterviewQuestion(q, history);
            const strategy = getAdaptiveStrategy(classification.type);
            buildAdaptiveSystemPrompt(basePrompt, strategy);
        }
        const end = process.hrtime.bigint();

        const totalMs = Number(end - start) / 1e6;
        const avgMs = totalMs / iterations;
        const avgUs = avgMs * 1000;

        console.log(`  Completed ${iterations} end-to-end adaptive compositions in ${totalMs.toFixed(2)}ms`);
        console.log(`  Average overhead: ${avgUs.toFixed(3)} microseconds (${avgMs.toFixed(5)} ms) per call`);
        assert.ok(avgMs < 0.1, `Overhead ${avgMs}ms exceeded 0.1ms threshold`);
    });

    console.log('\n========================================');
    console.log(`RESULTS: ${passed} PASSED, ${failed} FAILED`);
    console.log('========================================\n');

    if (failed > 0) {
        process.exit(1);
    }
}

runAllTests().catch(err => {
    console.error('Fatal test error:', err);
    process.exit(1);
});
