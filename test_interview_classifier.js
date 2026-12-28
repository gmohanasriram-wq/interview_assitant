/**
 * Phase 4.1 — Interview Question Classifier Test Suite
 *
 * Verifies the deterministic hybrid classifier in src/utils/prompts.js:
 * 1. 32 Canonical interview questions (Coding, System Design, Behavioral, Experience, Conceptual, Follow-Up, Ambiguous, General)
 * 2. 15 Adversarial edge cases (subtle phrasing, overlapping vocabulary, personal vs hypothetical attribution)
 * 3. Input sanitization (null, undefined, empty, whitespace, non-string)
 * 4. Immutability of conversation history
 * 5. Determinism across repeated executions
 * 6. Micro-benchmark measuring execution time in microseconds (< 0.1ms target)
 *
 * Run: node test_interview_classifier.js
 */

const { classifyInterviewQuestion, QUESTION_TYPES } = require('./src/utils/prompts');

const sampleHistory = Object.freeze([
    Object.freeze({ role: 'user', content: 'Tell me about how you built your microservices architecture.' }),
    Object.freeze({ role: 'assistant', content: 'We migrated from a monolith to event-driven microservices using Kafka and PostgreSQL.' }),
]);

// =========================================================================
// TEST DATASET
// =========================================================================

const CANONICAL_CASES = [
    // CODING (C1 - C5)
    { id: 'C1', input: 'Implement an LRU cache in Python.', history: null, expected: QUESTION_TYPES.CODING },
    { id: 'C2', input: 'How do you reverse a linked list?', history: null, expected: QUESTION_TYPES.CODING },
    { id: 'C3', input: 'How would you optimize this algorithm?', history: null, expected: QUESTION_TYPES.CODING },
    { id: 'C4', input: 'What is the time complexity of quicksort?', history: null, expected: QUESTION_TYPES.CODING },
    { id: 'C5', input: 'Write code to validate a binary search tree.', history: null, expected: QUESTION_TYPES.CODING },

    // SYSTEM_DESIGN (S1 - S5)
    { id: 'S1', input: 'Design WhatsApp.', history: null, expected: QUESTION_TYPES.SYSTEM_DESIGN },
    { id: 'S2', input: 'Design a URL shortener.', history: null, expected: QUESTION_TYPES.SYSTEM_DESIGN },
    { id: 'S3', input: 'How would you scale this to 10 million users?', history: null, expected: QUESTION_TYPES.SYSTEM_DESIGN },
    { id: 'S4', input: 'Design a distributed rate limiter.', history: null, expected: QUESTION_TYPES.SYSTEM_DESIGN },
    { id: 'S5', input: 'How would you handle sharding and replication?', history: null, expected: QUESTION_TYPES.SYSTEM_DESIGN },

    // BEHAVIORAL (B1 - B4)
    { id: 'B1', input: 'Tell me about a time you handled a conflict.', history: null, expected: QUESTION_TYPES.BEHAVIORAL },
    { id: 'B2', input: 'Describe a difficult project you worked on.', history: null, expected: QUESTION_TYPES.BEHAVIORAL },
    { id: 'B3', input: 'Tell me about a failure and what you learned.', history: null, expected: QUESTION_TYPES.BEHAVIORAL },
    { id: 'B4', input: 'How did you handle disagreement with a stakeholder?', history: null, expected: QUESTION_TYPES.BEHAVIORAL },

    // EXPERIENCE (E1 - E4)
    { id: 'E1', input: 'Why did you choose PostgreSQL?', history: null, expected: QUESTION_TYPES.EXPERIENCE },
    { id: 'E2', input: 'Tell me about your RentIt project.', history: null, expected: QUESTION_TYPES.EXPERIENCE },
    { id: 'E3', input: 'What was your personal contribution?', history: null, expected: QUESTION_TYPES.EXPERIENCE },
    { id: 'E4', input: 'Walk me through your resume.', history: null, expected: QUESTION_TYPES.EXPERIENCE },

    // CONCEPTUAL (K1 - K4)
    { id: 'K1', input: 'What is CAP theorem?', history: null, expected: QUESTION_TYPES.CONCEPTUAL },
    { id: 'K2', input: 'Explain database normalization.', history: null, expected: QUESTION_TYPES.CONCEPTUAL },
    { id: 'K3', input: 'What is the difference between a process and a thread?', history: null, expected: QUESTION_TYPES.CONCEPTUAL },
    { id: 'K4', input: 'What is a race condition?', history: null, expected: QUESTION_TYPES.CONCEPTUAL },

    // FOLLOW_UP (F1 - F5 with history)
    { id: 'F1', input: 'Why?', history: sampleHistory, expected: QUESTION_TYPES.FOLLOW_UP },
    { id: 'F2', input: 'Why choose that?', history: sampleHistory, expected: QUESTION_TYPES.FOLLOW_UP },
    { id: 'F3', input: 'How would you scale that?', history: sampleHistory, expected: QUESTION_TYPES.FOLLOW_UP },
    { id: 'F4', input: 'Can you explain further?', history: sampleHistory, expected: QUESTION_TYPES.FOLLOW_UP },
    { id: 'F5', input: 'What happens if that fails?', history: sampleHistory, expected: QUESTION_TYPES.FOLLOW_UP },

    // AMBIGUOUS DISAMBIGUATION (A1 - A3)
    { id: 'A1', input: 'Can you explain how you implemented caching?', history: null, expected: QUESTION_TYPES.EXPERIENCE },
    { id: 'A2', input: 'Explain how you would design a cache.', history: null, expected: QUESTION_TYPES.SYSTEM_DESIGN },
    { id: 'A3', input: 'How would you improve this?', history: sampleHistory, expected: QUESTION_TYPES.FOLLOW_UP },

    // GENERAL (G1 - G2)
    { id: 'G1', input: 'Can you hear me?', history: null, expected: QUESTION_TYPES.GENERAL },
    { id: 'G2', input: 'Tell me about yourself.', history: null, expected: QUESTION_TYPES.GENERAL },
];

const ADVERSARIAL_CASES = [
    { id: 'Adv1', input: 'How does your LRU cache work?', history: null, expected: QUESTION_TYPES.EXPERIENCE, note: 'Personal possessive "your" identifies personal project implementation' },
    { id: 'Adv2', input: 'How would you implement a rate limiter?', history: null, expected: QUESTION_TYPES.SYSTEM_DESIGN, note: 'Rate limiter is an architectural system design component' },
    { id: 'Adv3', input: 'What is the architecture of a CPU?', history: null, expected: QUESTION_TYPES.CONCEPTUAL, note: 'Textbook hardware concept definition, not a distributed system design' },
    { id: 'Adv4', input: 'Why is Redis faster than PostgreSQL?', history: null, expected: QUESTION_TYPES.CONCEPTUAL, note: 'Theoretical technology comparison, not personal choice' },
    { id: 'Adv5', input: 'Why did you use Redis?', history: null, expected: QUESTION_TYPES.EXPERIENCE, note: 'Personal choice in past project' },
    { id: 'Adv6', input: 'Design a class for an LRU cache.', history: null, expected: QUESTION_TYPES.CODING, note: 'OOP coding problem ("design a class"), not distributed system design' },
    { id: 'Adv7', input: 'Can you explain this algorithm?', history: sampleHistory, expected: QUESTION_TYPES.FOLLOW_UP, note: 'Referential demonstrative "this" with active history' },
    { id: 'Adv8', input: 'Can you explain the algorithm you implemented?', history: null, expected: QUESTION_TYPES.EXPERIENCE, note: 'Asks about candidate\'s personal past implementation' },
    { id: 'Adv9', input: 'How?', history: sampleHistory, expected: QUESTION_TYPES.FOLLOW_UP, note: 'Single-word standalone probe with history' },
    { id: 'Adv10', input: 'How do you implement binary search?', history: null, expected: QUESTION_TYPES.CODING, note: 'Generic algorithm implementation' },
    { id: 'Adv11', input: 'What about that?', history: sampleHistory, expected: QUESTION_TYPES.FOLLOW_UP, note: 'Referential probe with history' },
    { id: 'Adv12', input: 'What is this?', history: null, expected: QUESTION_TYPES.GENERAL, note: 'No history to resolve referent -> falls through to GENERAL' },
    { id: 'Adv13', input: 'How would you improve database indexing?', history: sampleHistory, expected: QUESTION_TYPES.CONCEPTUAL, note: 'Full topic name ("database indexing"), not a referential pronoun' },
    { id: 'Adv14', input: 'Write a SQL query to find duplicate users.', history: null, expected: QUESTION_TYPES.CODING, note: 'Explicit SQL code writing request' },
    { id: 'Adv15', input: 'Why is a linked list better than an array for insertions?', history: null, expected: QUESTION_TYPES.CODING, note: 'Data structure algorithmic trade-off' },
];

// =========================================================================
// TEST RUNNER
// =========================================================================

let passed = 0;
let failed = 0;

function assert(description, condition, details = '') {
    if (condition) {
        passed++;
        console.log(`  [PASS] ${description}`);
    } else {
        failed++;
        console.error(`  [FAIL] ${description} — ${details}`);
    }
}

console.log('=== TEST SUITE 1: CANONICAL 32-CASE TEST MATRIX ===');
for (const tc of CANONICAL_CASES) {
    const res = classifyInterviewQuestion(tc.input, tc.history);
    const ok = res.type === tc.expected;
    assert(
        `[${tc.id}] "${tc.input}" -> ${tc.expected}`,
        ok,
        `Expected ${tc.expected}, got ${res.type} (confidence: ${res.confidence}, signals: ${res.matchedSignals.join(', ')})`
    );
}

console.log('\n=== TEST SUITE 2: ADVERSARIAL & DISAMBIGUATION CASES ===');
for (const tc of ADVERSARIAL_CASES) {
    const res = classifyInterviewQuestion(tc.input, tc.history);
    const ok = res.type === tc.expected;
    assert(
        `[${tc.id}] "${tc.input}" -> ${tc.expected}`,
        ok,
        `Expected ${tc.expected}, got ${res.type} (${tc.note})`
    );
}

console.log('\n=== TEST SUITE 3: INPUT SANITIZATION & EDGE CASES ===');
{
    const rEmpty = classifyInterviewQuestion('');
    assert('Empty string returns GENERAL', rEmpty.type === QUESTION_TYPES.GENERAL && rEmpty.confidence === 0.0);

    const rWhitespace = classifyInterviewQuestion('    ');
    assert('Whitespace-only string returns GENERAL', rWhitespace.type === QUESTION_TYPES.GENERAL && rWhitespace.confidence === 0.0);

    const rNull = classifyInterviewQuestion(null);
    assert('Null returns GENERAL', rNull.type === QUESTION_TYPES.GENERAL && rNull.confidence === 0.0);

    const rUndefined = classifyInterviewQuestion(undefined);
    assert('Undefined returns GENERAL', rUndefined.type === QUESTION_TYPES.GENERAL && rUndefined.confidence === 0.0);

    const rNumber = classifyInterviewQuestion(12345);
    assert('Non-string number returns GENERAL', rNumber.type === QUESTION_TYPES.GENERAL && rNumber.confidence === 0.0);

    const rObj = classifyInterviewQuestion({ text: 'Design WhatsApp' });
    assert('Object returns GENERAL without throwing', rObj.type === QUESTION_TYPES.GENERAL && rObj.confidence === 0.0);
}

console.log('\n=== TEST SUITE 4: IMMUTABILITY OF CONVERSATION HISTORY ===');
{
    const mutableHistory = [
        { role: 'user', content: 'What is PostgreSQL?' },
        { role: 'assistant', content: 'PostgreSQL is an open-source relational database.' }
    ];
    const originalLength = mutableHistory.length;
    const firstTurnSnapshot = JSON.stringify(mutableHistory[0]);

    classifyInterviewQuestion('Why choose that?', mutableHistory);

    assert('History array length unchanged', mutableHistory.length === originalLength);
    assert('History turn content untouched', JSON.stringify(mutableHistory[0]) === firstTurnSnapshot);
}

console.log('\n=== TEST SUITE 5: DETERMINISM ===');
{
    const testPrompt = 'Implement an LRU cache in Python.';
    const baseline = JSON.stringify(classifyInterviewQuestion(testPrompt));
    let allIdentical = true;

    for (let i = 0; i < 50; i++) {
        const run = JSON.stringify(classifyInterviewQuestion(testPrompt));
        if (run !== baseline) {
            allIdentical = false;
            break;
        }
    }
    assert('100% deterministic across 50 consecutive runs', allIdentical);
}

console.log('\n=== TEST SUITE 6: MICRO-BENCHMARK (LATENCY TEST) ===');
{
    const benchmarkQuestions = [
        'Implement an LRU cache in Python.',
        'Design WhatsApp.',
        'Tell me about a time you handled a conflict.',
        'Why did you choose PostgreSQL?',
        'What is CAP theorem?',
        'Why choose that?',
        'How does your LRU cache work?',
        'Can you hear me?'
    ];

    const iterations = 10000;
    const start = process.hrtime.bigint();

    for (let i = 0; i < iterations; i++) {
        const q = benchmarkQuestions[i % benchmarkQuestions.length];
        const h = i % 2 === 0 ? sampleHistory : null;
        classifyInterviewQuestion(q, h);
    }

    const end = process.hrtime.bigint();
    const totalMs = Number(end - start) / 1e6;
    const avgUs = (totalMs / iterations) * 1000;

    console.log(`  Completed ${iterations} classifications in ${totalMs.toFixed(2)}ms`);
    console.log(`  Average classification latency: ${avgUs.toFixed(3)} microseconds (${(avgUs / 1000).toFixed(5)} ms) per call`);
    assert('Classification latency is under 0.1ms (100 us)', avgUs < 100, `Average: ${avgUs.toFixed(2)} us`);
}

console.log(`\n========================================`);
console.log(`RESULTS: ${passed} PASSED, ${failed} FAILED`);
console.log(`========================================`);

if (failed > 0) {
    process.exit(1);
} else {
    process.exit(0);
}

