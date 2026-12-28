#!/usr/bin/env node
/**
 * Test runner for MeetPilot AI.
 *
 * Usage:
 *   node scripts/run-tests.js              # plain-Node suites (default)
 *   node scripts/run-tests.js --electron   # deterministic Electron suites (mocked, isolated temp home)
 *   node scripts/run-tests.js --live       # LIVE suites against real APIs/keys (not isolated)
 *
 * Also available as npm scripts: `npm test`, `npm run test:electron`, `npm run test:live`.
 */

const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const repoRoot = path.resolve(__dirname, '..');
const args = process.argv.slice(2);
const isElectron = args.includes('--electron');
const isLive = args.includes('--live');

const NODE_TESTS = [
    'test_adaptive_strategies.js',
    'test_interview_classifier.js',
    'test_phase4_3_adaptive_pipeline.js',
    'test_phase5_hardening.js',
    'test_quota_model_selection.js',
    'test_audit_fixes.js', // optional, added by audit fixes
];

const ELECTRON_TESTS = [
    'test_fallback_audit.js',
    'test_phase3a1b_verify.js',
    'test_preemptible_fragment.js',
    'test_renderer_optimization.js',
    'test_short_fragment_guard.js',
    'test_timeout_fallback.js',
];

// LIVE tests hit real Groq/Gemini APIs using the user's real keys and network.
// They are never run by `npm test` or `npm run test:electron`; only via `npm run test:live`.
const LIVE_TESTS = ['test_baseline_controlled.js', 'verify_vad_production.js'];

const NODE_TIMEOUT_MS = 300000;
const ELECTRON_TIMEOUT_MS = 180000;
const LIVE_TIMEOUT_MS = 300000;

function makeTempHome(prefix) {
    return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function removeTempDir(dir) {
    try {
        fs.rmSync(dir, { recursive: true, force: true });
    } catch (err) {
        // best-effort cleanup
    }
}

function runSuite(mode) {
    let tests;
    let tempHome = null;
    let electronBinary = null;

    if (mode === 'live') {
        tests = LIVE_TESTS;
    } else if (mode === 'electron') {
        tests = ELECTRON_TESTS;
        try {
            electronBinary = require('electron');
        } catch (err) {
            console.error('[runner] Unable to resolve Electron binary:', err.message);
            process.exit(1);
        }
        tempHome = makeTempHome('meetpilot-electron-home-');
    } else {
        tests = NODE_TESTS;
        tempHome = makeTempHome('meetpilot-node-home-');
    }

    console.log(`\n[runner] Mode: ${mode === 'live' ? 'LIVE (real APIs/keys)' : mode}`);
    if (mode === 'live') {
        console.log('[runner] WARNING: live tests use your real config, API keys, and network access.');
    } else {
        console.log('[runner] Isolated temp home:', tempHome);
    }

    const results = [];

    for (const testFile of tests) {
        const fullPath = path.join(repoRoot, testFile);
        if (!fs.existsSync(fullPath)) {
            if (testFile === 'test_audit_fixes.js') {
                console.log(`\n[runner] SKIP ${testFile} (not present)`);
                results.push({ file: testFile, status: 'SKIP', exitCode: null, durationMs: 0 });
                continue;
            }
            console.error(`\n[runner] FAIL ${testFile} (file not found)`);
            results.push({ file: testFile, status: 'FAIL', exitCode: null, durationMs: 0, error: 'missing file' });
            continue;
        }

        const start = Date.now();
        let result;
        if (mode === 'live') {
            const childEnv = { ...process.env };
            delete childEnv.ELECTRON_RUN_AS_NODE;
            let binary = electronBinary;
            if (!binary) {
                try {
                    binary = require('electron');
                } catch (err) {
                    console.error('[runner] Unable to resolve Electron binary:', err.message);
                    process.exit(1);
                }
            }
            result = spawnSync(binary, [testFile], {
                cwd: repoRoot,
                stdio: 'inherit',
                timeout: LIVE_TIMEOUT_MS,
                env: childEnv,
            });
        } else if (mode === 'electron') {
            const childEnv = { ...process.env };
            delete childEnv.ELECTRON_RUN_AS_NODE;
            childEnv.USERPROFILE = tempHome;
            childEnv.HOME = tempHome;
            childEnv.APPDATA = tempHome;
            result = spawnSync(electronBinary, [testFile], {
                cwd: repoRoot,
                stdio: 'inherit',
                timeout: ELECTRON_TIMEOUT_MS,
                env: childEnv,
            });
        } else {
            const childEnv = { ...process.env, USERPROFILE: tempHome, HOME: tempHome };
            result = spawnSync(process.execPath, [testFile], {
                cwd: repoRoot,
                stdio: 'inherit',
                timeout: NODE_TIMEOUT_MS,
                env: childEnv,
            });
        }
        const durationMs = Date.now() - start;
        const timedOut = Boolean(result.error && result.error.code === 'ETIMEDOUT');
        const exitCode = result.status;
        const passed = !timedOut && !result.error && exitCode === 0;
        const status = timedOut ? 'TIMEOUT' : passed ? 'PASS' : 'FAIL';

        if (result.error && !timedOut) {
            console.error(`[runner] ${testFile} spawn error: ${result.error.message}`);
        }
        results.push({ file: testFile, status, exitCode, durationMs, timedOut });
    }

    if (tempHome) removeTempDir(tempHome);

    console.log('\n============================== TEST SUMMARY ==============================');
    let failed = 0;
    for (const r of results) {
        if (r.status === 'FAIL' || r.status === 'TIMEOUT') failed++;
        const code = r.exitCode === null ? '-' : String(r.exitCode);
        console.log(
            `[${r.status}] ${r.file} (exit=${code}, ${(r.durationMs / 1000).toFixed(1)}s)`
        );
    }
    console.log('=========================================================================');
    console.log(`[runner] ${results.length - failed} passed, ${failed} failed/skipped-failed, ${results.length} total`);

    if (failed > 0) process.exit(1);
    process.exit(0);
}

if (isElectron && isLive) {
    console.error('[runner] --electron and --live cannot be combined.');
    process.exit(1);
}

runSuite(isLive ? 'live' : isElectron ? 'electron' : 'node');
