/**
 * Test suite for Phase 4.2: Adaptive Response Strategy Templates.
 *
 * Validates:
 * 1. Completeness & schema compliance for all 7 QUESTION_TYPES.
 * 2. Content specificity (CODING, SYSTEM_DESIGN, BEHAVIORAL, EXPERIENCE, CONCEPTUAL, FOLLOW_UP, GENERAL).
 * 3. Strategy retrieval & safe fallback behavior in getAdaptiveStrategy().
 * 4. Immutability and freeze guarantees.
 * 5. End-to-end classifier-to-strategy integration.
 * 6. Dynamic prompt composition via buildAdaptiveSystemPrompt().
 * 7. Micro-benchmark execution latency (< 0.05ms).
 *
 * Runs with plain Node.js:
 *   node test_adaptive_strategies.js
 */

const assert = require('assert');
const {
    QUESTION_TYPES,
    classifyInterviewQuestion,
    ADAPTIVE_STRATEGIES,
    getAdaptiveStrategy,
    buildAdaptiveSystemPrompt,
} = require('./src/utils/prompts');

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

console.log('\n=== TEST SUITE 1: STRATEGY SCHEMA & COMPLETENESS ===');

const REQUIRED_TYPES = [
    QUESTION_TYPES.CODING,
    QUESTION_TYPES.SYSTEM_DESIGN,
    QUESTION_TYPES.BEHAVIORAL,
    QUESTION_TYPES.EXPERIENCE,
    QUESTION_TYPES.CONCEPTUAL,
    QUESTION_TYPES.FOLLOW_UP,
    QUESTION_TYPES.GENERAL,
];

runTest('Suite 1', 'ADAPTIVE_STRATEGIES contains exactly all 7 question types', () => {
    const keys = Object.keys(ADAPTIVE_STRATEGIES);
    assert.strictEqual(keys.length, 7, `Expected 7 strategies, got ${keys.length}`);
    for (const type of REQUIRED_TYPES) {
        assert.ok(ADAPTIVE_STRATEGIES[type], `Missing strategy for ${type}`);
    }
});

for (const type of REQUIRED_TYPES) {
    runTest('Suite 1', `Strategy for ${type} conforms to standard schema`, () => {
        const strategy = ADAPTIVE_STRATEGIES[type];
        assert.ok(strategy, `Strategy ${type} not found`);
        assert.strictEqual(strategy.type, type, `Strategy type mismatch: expected ${type}, got ${strategy.type}`);
        assert.strictEqual(typeof strategy.formatInstructions, 'string', 'formatInstructions must be a string');
        assert.ok(strategy.formatInstructions.length > 20, 'formatInstructions must be non-empty and substantive');
        assert.ok(strategy.formatInstructions.length < 1000, `formatInstructions must be compact (<1000 chars, got ${strategy.formatInstructions.length})`);

        // Ensure no candidate or resume data leaked into strategy
        assert.ok(!strategy.formatInstructions.includes('RentIt'), 'Leaked project specific info');
        assert.ok(!strategy.formatInstructions.includes('candidate'), 'Leaked candidate context');
        assert.ok(!strategy.formatInstructions.includes('apiKey'), 'Leaked API details');
    });
}

console.log('\n=== TEST SUITE 2: CONTENT SPECIFICITY & STRUCTURAL REQUIREMENTS ===');

runTest('Suite 2', 'CODING strategy specifies Approach, Code block, Time & Space complexity', () => {
    const s = ADAPTIVE_STRATEGIES[QUESTION_TYPES.CODING].formatInstructions;
    assert.ok(/approach/i.test(s), 'Must specify approach/intuition');
    assert.ok(/code/i.test(s), 'Must specify code');
    assert.ok(/markdown/i.test(s) || /block/i.test(s), 'Must specify markdown code block');
    assert.ok(/time/i.test(s), 'Must specify time complexity');
    assert.ok(/space/i.test(s), 'Must specify space complexity');
});

runTest('Suite 2', 'SYSTEM_DESIGN strategy specifies Architecture, Data/Storage, and Scalability/Trade-offs', () => {
    const s = ADAPTIVE_STRATEGIES[QUESTION_TYPES.SYSTEM_DESIGN].formatInstructions;
    assert.ok(/architecture/i.test(s) || /component/i.test(s), 'Must specify architecture/components');
    assert.ok(/storage|data/i.test(s), 'Must specify storage or data schema/partitioning');
    assert.ok(/scalability|trade-off|bottleneck/i.test(s), 'Must specify scalability or trade-offs');
});

runTest('Suite 2', 'BEHAVIORAL strategy specifies STAR components (Situation, Task, Action, Result)', () => {
    const s = ADAPTIVE_STRATEGIES[QUESTION_TYPES.BEHAVIORAL].formatInstructions;
    assert.ok(/situation/i.test(s), 'Must mention Situation');
    assert.ok(/task/i.test(s), 'Must mention Task');
    assert.ok(/action/i.test(s), 'Must mention Action');
    assert.ok(/result/i.test(s), 'Must mention Result');
});

runTest('Suite 2', 'EXPERIENCE strategy specifies first-person ownership and technical rationale', () => {
    const s = ADAPTIVE_STRATEGIES[QUESTION_TYPES.EXPERIENCE].formatInstructions;
    assert.ok(/first person|personal/i.test(s), 'Must mention first-person perspective');
    assert.ok(/rationale|why/i.test(s), 'Must mention rationale for choices');
    assert.ok(/impact|outcome|metrics/i.test(s), 'Must mention impact or outcome');
});

runTest('Suite 2', 'CONCEPTUAL strategy specifies Definition, Mechanics/Differences, and Example', () => {
    const s = ADAPTIVE_STRATEGIES[QUESTION_TYPES.CONCEPTUAL].formatInstructions;
    assert.ok(/definition/i.test(s), 'Must mention definition');
    assert.ok(/mechanic|how it works|difference/i.test(s), 'Must mention mechanics or differences');
    assert.ok(/example|use case/i.test(s), 'Must mention practical example');
});

runTest('Suite 2', 'FOLLOW_UP strategy specifies immediate answer and forbids repetition', () => {
    const s = ADAPTIVE_STRATEGIES[QUESTION_TYPES.FOLLOW_UP].formatInstructions;
    assert.ok(/immediate|directly/i.test(s), 'Must specify immediate answer');
    assert.ok(/not repeat|previous/i.test(s), 'Must instruct not to repeat previous answer');
});

runTest('Suite 2', 'GENERAL strategy specifies concise, direct conversational talking points', () => {
    const s = ADAPTIVE_STRATEGIES[QUESTION_TYPES.GENERAL].formatInstructions;
    assert.ok(/concise|short/i.test(s), 'Must specify conciseness');
    assert.ok(/direct|speak/i.test(s), 'Must specify direct ready-to-speak answer');
});

console.log('\n=== TEST SUITE 3: STRATEGY RETRIEVAL & FALLBACK BEHAVIOR ===');

for (const type of REQUIRED_TYPES) {
    runTest('Suite 3', `getAdaptiveStrategy("${type}") returns valid matching strategy`, () => {
        const strat = getAdaptiveStrategy(type);
        assert.ok(strat, `Failed to retrieve strategy for ${type}`);
        assert.strictEqual(strat.type, type);
    });
}

runTest('Suite 3', 'getAdaptiveStrategy with unknown type falls back to GENERAL', () => {
    const strat = getAdaptiveStrategy('UNKNOWN_TYPE');
    assert.strictEqual(strat.type, QUESTION_TYPES.GENERAL);
});

runTest('Suite 3', 'getAdaptiveStrategy with null falls back to GENERAL', () => {
    const strat = getAdaptiveStrategy(null);
    assert.strictEqual(strat.type, QUESTION_TYPES.GENERAL);
});

runTest('Suite 3', 'getAdaptiveStrategy with undefined falls back to GENERAL', () => {
    const strat = getAdaptiveStrategy(undefined);
    assert.strictEqual(strat.type, QUESTION_TYPES.GENERAL);
});

runTest('Suite 3', 'getAdaptiveStrategy with empty string falls back to GENERAL', () => {
    const strat = getAdaptiveStrategy('');
    assert.strictEqual(strat.type, QUESTION_TYPES.GENERAL);
});

runTest('Suite 3', 'getAdaptiveStrategy with number falls back to GENERAL', () => {
    const strat = getAdaptiveStrategy(12345);
    assert.strictEqual(strat.type, QUESTION_TYPES.GENERAL);
});

runTest('Suite 3', 'getAdaptiveStrategy with object falls back to GENERAL', () => {
    const strat = getAdaptiveStrategy({ invalid: true });
    assert.strictEqual(strat.type, QUESTION_TYPES.GENERAL);
});

console.log('\n=== TEST SUITE 4: IMMUTABILITY & SAFETY ===');

runTest('Suite 4', 'ADAPTIVE_STRATEGIES object is frozen', () => {
    assert.ok(Object.isFrozen(ADAPTIVE_STRATEGIES), 'ADAPTIVE_STRATEGIES must be frozen');
});

for (const type of REQUIRED_TYPES) {
    runTest('Suite 4', `Strategy ${type} object is individually frozen`, () => {
        assert.ok(Object.isFrozen(ADAPTIVE_STRATEGIES[type]), `Strategy ${type} must be frozen`);
    });
}

runTest('Suite 4', 'Modifying ADAPTIVE_STRATEGIES does not mutate properties', () => {
    try {
        ADAPTIVE_STRATEGIES.NEW_PROPERTY = 'illegal';
    } catch {
        // Expected in strict mode
    }
    assert.strictEqual(ADAPTIVE_STRATEGIES.NEW_PROPERTY, undefined);
});

console.log('\n=== TEST SUITE 5: CLASSIFIER-TO-STRATEGY PIPELINE INTEGRATION ===');

const PIPELINE_CASES = [
    { question: 'Implement an LRU cache in Python.', history: null, expectedType: QUESTION_TYPES.CODING },
    { question: 'Design WhatsApp.', history: null, expectedType: QUESTION_TYPES.SYSTEM_DESIGN },
    { question: 'Tell me about a time you handled a conflict.', history: null, expectedType: QUESTION_TYPES.BEHAVIORAL },
    { question: 'Why did you choose PostgreSQL?', history: null, expectedType: QUESTION_TYPES.EXPERIENCE },
    { question: 'What is CAP theorem?', history: null, expectedType: QUESTION_TYPES.CONCEPTUAL },
    { question: 'Why?', history: [{ role: 'user', content: 'Tell me about DBs' }], expectedType: QUESTION_TYPES.FOLLOW_UP },
    { question: 'Can you hear me?', history: null, expectedType: QUESTION_TYPES.GENERAL },
];

for (const tc of PIPELINE_CASES) {
    runTest('Suite 5', `Pipeline: "${tc.question}" -> ${tc.expectedType} -> Matching Strategy`, () => {
        const classification = classifyInterviewQuestion(tc.question, tc.history);
        assert.strictEqual(classification.type, tc.expectedType);
        const strategy = getAdaptiveStrategy(classification.type);
        assert.strictEqual(strategy.type, tc.expectedType);
        assert.ok(strategy.formatInstructions.length > 0);
    });
}

console.log('\n=== TEST SUITE 6: ADAPTIVE PROMPT COMPOSITION (ARCHITECTURAL TESTS) ===');

// TEST A — BASE PROMPT PRESERVATION
runTest('Suite 6', 'TEST A: Base prompt sections preserved completely', () => {
    const basePrompt = `You are an interview assistant.
PROFILE_INSTRUCTIONS: Act as on-screen teleprompter.
CANDIDATE_CONTEXT: 5 years Python experience.
SEARCH_INSTRUCTIONS: Search recent events.
OUTPUT_INSTRUCTIONS: Direct markdown response.`;

    const codingStrategy = getAdaptiveStrategy(QUESTION_TYPES.CODING);
    const result = buildAdaptiveSystemPrompt(basePrompt, codingStrategy);

    assert.ok(result.includes('PROFILE_INSTRUCTIONS: Act as on-screen teleprompter.'));
    assert.ok(result.includes('CANDIDATE_CONTEXT: 5 years Python experience.'));
    assert.ok(result.includes('SEARCH_INSTRUCTIONS: Search recent events.'));
    assert.ok(result.includes('OUTPUT_INSTRUCTIONS: Direct markdown response.'));
    assert.ok(result.startsWith(basePrompt));
});

// TEST B — STRATEGY INJECTION
runTest('Suite 6', 'TEST B: Strategy format instructions injected and base prompt preserved', () => {
    const basePrompt = 'Base prompt text';
    const strategy = getAdaptiveStrategy(QUESTION_TYPES.SYSTEM_DESIGN);
    const result = buildAdaptiveSystemPrompt(basePrompt, strategy);

    assert.ok(result.includes(basePrompt));
    assert.ok(result.includes(strategy.formatInstructions));
    assert.strictEqual(typeof result, 'string');
    assert.notStrictEqual(result, basePrompt);
    assert.strictEqual(result, `${basePrompt}\n\n${strategy.formatInstructions}`);
});

// TEST C — NO RECONSTRUCTION (Distinctive synthetic markers)
runTest('Suite 6', 'TEST C: No reconstruction - synthetic markers survive unchanged without profile/customPrompt/search args', () => {
    const syntheticPrompt = `INTRO_MARKER_998
PROFILE_MARKER_123
CANDIDATE_MARKER_456
SEARCH_MARKER_789
OUTPUT_MARKER_000`;

    const result = buildAdaptiveSystemPrompt(syntheticPrompt, getAdaptiveStrategy(QUESTION_TYPES.BEHAVIORAL));

    assert.ok(result.includes('INTRO_MARKER_998'));
    assert.ok(result.includes('PROFILE_MARKER_123'));
    assert.ok(result.includes('CANDIDATE_MARKER_456'));
    assert.ok(result.includes('SEARCH_MARKER_789'));
    assert.ok(result.includes('OUTPUT_MARKER_000'));
    assert.ok(result.includes('**RESPONSE STRUCTURE (BEHAVIORAL / STAR):**'));
});

// TEST D — MISSING STRATEGY
runTest('Suite 6', 'TEST D: Missing strategy (null or undefined) returns basePrompt unchanged', () => {
    const basePrompt = 'Standard base prompt text';

    assert.strictEqual(buildAdaptiveSystemPrompt(basePrompt, null), basePrompt);
    assert.strictEqual(buildAdaptiveSystemPrompt(basePrompt, undefined), basePrompt);
});

// TEST E — UNKNOWN STRING STRATEGY & STRING RESOLUTION
runTest('Suite 6', 'TEST E: String question-type support and unknown type fallback', () => {
    const basePrompt = 'Standard base prompt text';

    const codingResult = buildAdaptiveSystemPrompt(basePrompt, 'CODING');
    assert.ok(codingResult.includes('**RESPONSE STRUCTURE (CODING):**'));
    assert.ok(codingResult.startsWith(basePrompt));

    const unknownResult = buildAdaptiveSystemPrompt(basePrompt, 'UNKNOWN');
    assert.ok(unknownResult.includes('**RESPONSE STRUCTURE (GENERAL / CONVERSATIONAL):**'));
    assert.ok(unknownResult.startsWith(basePrompt));
});

// TEST F — IMMUTABILITY
runTest('Suite 6', 'TEST F: Immutability of basePrompt, strategy object, and ADAPTIVE_STRATEGIES', () => {
    const basePrompt = 'Immutable base prompt';
    const strategy = getAdaptiveStrategy(QUESTION_TYPES.EXPERIENCE);
    const originalStrategyFormat = strategy.formatInstructions;

    const result = buildAdaptiveSystemPrompt(basePrompt, strategy);

    assert.strictEqual(basePrompt, 'Immutable base prompt');
    assert.strictEqual(strategy.formatInstructions, originalStrategyFormat);
    assert.ok(Object.isFrozen(strategy));
    assert.ok(Object.isFrozen(ADAPTIVE_STRATEGIES));
    assert.notStrictEqual(result, basePrompt);
});

// Safe handling of empty or non-string basePrompt
runTest('Suite 6', 'Safe handling of empty or non-string basePrompt', () => {
    assert.strictEqual(buildAdaptiveSystemPrompt('', 'CODING'), '');
    assert.strictEqual(buildAdaptiveSystemPrompt(null, 'CODING'), '');
    assert.strictEqual(buildAdaptiveSystemPrompt(undefined, 'CODING'), '');
});

console.log('\n=== TEST SUITE 7: MICRO-BENCHMARK (LATENCY TEST) ===');

runTest('Suite 7', '10,000 getAdaptiveStrategy lookups complete in under 50 microseconds on average', () => {
    const iterations = 10000;
    const testTypes = [...REQUIRED_TYPES, 'UNKNOWN', null, undefined];

    const start = process.hrtime.bigint();
    for (let i = 0; i < iterations; i++) {
        const type = testTypes[i % testTypes.length];
        getAdaptiveStrategy(type);
    }
    const end = process.hrtime.bigint();

    const totalDurationNs = Number(end - start);
    const totalDurationMs = totalDurationNs / 1e6;
    const avgNs = totalDurationNs / iterations;
    const avgUs = avgNs / 1000;
    const avgMs = avgUs / 1000;

    console.log(`  Completed ${iterations} strategy lookups in ${totalDurationMs.toFixed(2)}ms`);
    console.log(`  Average lookup latency: ${avgUs.toFixed(3)} microseconds (${avgMs.toFixed(5)} ms) per call`);

    assert.ok(avgMs < 0.05, `Strategy lookup latency exceeded threshold: ${avgMs}ms >= 0.05ms`);
});

console.log('\n========================================');
console.log(`RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log('========================================\n');

if (failed > 0) {
    process.exit(1);
}

