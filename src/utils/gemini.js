const { GoogleGenAI, Modality, EndSensitivity } = require('@google/genai');
const { BrowserWindow, ipcMain } = require('electron');
const { spawn } = require('child_process');
const { saveDebugAudio } = require('../audioUtils');
const {
    getSystemPrompt,
    classifyInterviewQuestion,
    getAdaptiveStrategy,
    buildAdaptiveSystemPrompt
} = require('./prompts');
const storage = require('../storage');
const { getAvailableModel, incrementLimitCount, getApiKey, getGroqApiKey, incrementCharUsage, getModelForToday, getPreferences } = storage;
const { getTelemetry } = require('./telemetry');

// Content-bearing logs (transcripts, answers, prompts) are opt-in only
const DEBUG_CONTENT = process.env.DEBUG_CONTENT === '1';
function logContent(...args) {
    if (DEBUG_CONTENT) console.log(...args);
}

// Groq stream idle timeout (resets on every received chunk)
const GROQ_IDLE_TIMEOUT_MS = Math.max(20, Number(process.env.MEETPILOT_GROQ_IDLE_TIMEOUT_MS) || 10000);
// Hard deadline for the Gemini fallback (independent of SDK behavior)
const GEMINI_FALLBACK_TIMEOUT_MS = Math.max(50, Number(process.env.MEETPILOT_GEMINI_TIMEOUT_MS) || 20000);

// Lazy-loaded to avoid circular dependency (localai.js imports from gemini.js)
let _localai = null;
function getLocalAi() {
    if (!_localai) _localai = require('./localai');
    return _localai;
}

// Provider mode: 'byok' or 'local'
let currentProviderMode = 'byok';

// Groq conversation history for context
let groqConversationHistory = [];

// Keep only the last 5 conversation pairs
const MAX_HISTORY_MESSAGES = 10;

// Debug counters for generateAnswer invocations
let activeGenerateAnswer = 0;
let nextGenerateAnswerId = 1;

// Conversation tracking variables
let currentSessionId = null;
let currentTranscription = '';
let pendingTranscript = '';

// Phase 3B-4A: a premature Live turn commit (triggered by an intra-utterance pause) can
// deliver a fragment such as "question" as though it were a complete question, spending a
// Groq generation on it and occupying the FIFO queue the real question then waits behind.
// Suspicious fragments are held briefly so a continuation can be stitched onto them.
let pendingFragmentBuffer = '';
let fragmentGraceTimer = null;
const FRAGMENT_GRACE_MS = 500;

// Phase 3B-4B: Preemptible fragment generation
// An in-flight Groq generation initiated by a suspicious short fragment can be aborted
// immediately if a subsequent query arrives, unblocking the FIFO queue.
let inFlightFragmentController = null;

class PreemptionError extends Error {
    constructor(reason = 'Preempted by incoming query') {
        super(reason);
        this.name = 'PreemptionError';
        this.isPreemption = true;
    }
}

function isPreemptionError(err, signal) {
    if (!err && !signal) return false;
    if (signal && signal.aborted) {
        if (signal.reason?.isPreemption || signal.reason?.name === 'PreemptionError') {
            return true;
        }
    }
    if (err) {
        if (err.isPreemption || err.name === 'PreemptionError') return true;
        if (err.cause?.isPreemption || err.cause?.name === 'PreemptionError') return true;
        if (signal?.aborted && (signal.reason?.isPreemption || signal.reason?.name === 'PreemptionError')) return true;
    }
    return false;
}

function preemptInFlightFragment(reasonText = 'Preempted by incoming query') {
    if (inFlightFragmentController) {
        console.log(`[Preemption] Aborting in-flight fragment generation: ${reasonText}`);
        const controller = inFlightFragmentController;
        inFlightFragmentController = null;
        controller.abort(new PreemptionError(reasonText));
        return true;
    }
    return false;
}

let conversationHistory = [];
let screenAnalysisHistory = [];
let currentProfile = null;
let currentCustomPrompt = null;
let isInitializingSession = false;
let currentSystemPrompt = null;

// Phase 4.3: Lightweight telemetry cache for classification inspection
let lastClassificationTelemetry = null;
function getLastClassificationTelemetry() {
    return lastClassificationTelemetry ? { ...lastClassificationTelemetry } : null;
}

function formatSpeakerResults(results) {
    let text = '';
    for (const result of results) {
        if (result.transcript && result.speakerId) {
            const speakerLabel = result.speakerId === 1 ? 'Interviewer' : 'Candidate';
            text += `[${speakerLabel}]: ${result.transcript}\n`;
        }
    }
    return text;
}

// Helper function to clean transcript
function cleanTranscript(text) {
    // Trim whitespace
    let cleaned = text.trim();

    // Return null if empty or whitespace-only
    if (cleaned === '') {
        return null;
    }

    // Collapse multiple spaces
    cleaned = cleaned.replace(/\s+/g, ' ');

    return cleaned;
}

/**
 * True when a transcript looks like a fragment of a longer utterance rather than a complete
 * question. Syntactically complete short questions are never fragments: a terminal '?' or an
 * imperative technical starter means the speaker finished a thought, however briefly.
 * Threshold validated against the Phase 3B-4A acceptance benchmark (0 false positives,
 * 0 false negatives over 14 inputs).
 */
function isSuspiciousFragment(text) {
    const trimmed = text.trim();
    if (!trimmed) return false;

    const words = trimmed.split(/\s+/).length;
    const chars = trimmed.length;

    // Complete question
    if (trimmed.endsWith('?') && words >= 2) return false;

    // Complete imperative-style query
    if (/^(explain|describe|define|compare|implement|summarize|detail)\b/i.test(trimmed) && words >= 2) {
        return false;
    }

    // Suspicious short fragment
    return words < 4 && chars < 20;
}

function cancelFragmentGrace() {
    if (fragmentGraceTimer) {
        clearTimeout(fragmentGraceTimer);
        fragmentGraceTimer = null;
    }
}

/** Drops a held fragment and its timer. Used on session reset, reconnect and close so a
 *  late timer cannot dispatch into a dead session. */
function resetFragmentGuard() {
    cancelFragmentGrace();
    pendingFragmentBuffer = '';
    preemptInFlightFragment('Fragment guard reset');
}

/**
 * Routes a committed transcript to answer generation, holding suspicious fragments for a
 * short grace window so a continuation can be stitched on instead of dispatching a throwaway
 * answer. Emits at most one generateAnswer() per utterance.
 */
async function dispatchTranscript(rawTranscript) {
    let text = cleanTranscript(rawTranscript);
    if (text === null) return;

    // A held fragment means the previous turn was cut short: stitch rather than dispatch.
    if (pendingFragmentBuffer) {
        text = cleanTranscript(`${pendingFragmentBuffer} ${text}`) || text;
        pendingFragmentBuffer = '';
        cancelFragmentGrace();
        logContent('Stitched fragment into continuation:', text);
    }

    if (isSuspiciousFragment(text)) {
        preemptInFlightFragment(`Preempted by incoming fragment: "${text}"`);
        if (fragmentGraceTimer) clearTimeout(fragmentGraceTimer);
        pendingFragmentBuffer = text;
        logContent(`Holding possible fragment for ${FRAGMENT_GRACE_MS}ms:`, text);
        fragmentGraceTimer = setTimeout(() => {
            fragmentGraceTimer = null;
            const held = pendingFragmentBuffer;
            pendingFragmentBuffer = '';
            if (!held) return;
            logContent('Fragment grace expired, dispatching:', held);
            pendingTranscript = held;
            processPendingTranscript().catch(error =>
                console.error('Error dispatching held fragment:', error)
            );
        }, FRAGMENT_GRACE_MS);
        return;
    }

    // Substantive query: dispatch immediately, no added latency.
    pendingTranscript = text;
    await processPendingTranscript();
}

module.exports.formatSpeakerResults = formatSpeakerResults;

/**
 * Internal helper: cleans the pending transcript and starts answer generation.
 * Used both by the Live‑session generationComplete handler and by the IPC endpoint.
 * @returns {{success: boolean, error?: string}}
 */
async function processPendingTranscript() {
    if (!pendingTranscript || pendingTranscript.trim() === '') {
        return { success: false, error: 'No pending transcript' };
    }

    const cleaned = cleanTranscript(pendingTranscript);
    if (cleaned === null) {
        return { success: false, error: 'Invalid transcript after cleaning' };
    }

    logContent('Final transcript:', cleaned);
    pendingTranscript = '';
    getTelemetry().onTranscript(cleaned, 'pendingTranscript');
    try {
        await generateAnswer(cleaned);
        return { success: true };
    } catch (error) {
        console.error('Error sending pending transcript:', error);
        return { success: false, error: error.message };
    }
}

// Audio capture variables
let systemAudioProc = null;
let messageBuffer = '';


// Reconnection variables
let isUserClosing = false;
let sessionParams = null;
let reconnectAttempts = 0;
let sessionGeneration = 0;
const MAX_RECONNECT_ATTEMPTS = 3;
// Read at call time so tests (and diagnostics) can tune the delay without reloading the module.
function getReconnectDelayMs() {
    const raw = process.env.MEETPILOT_RECONNECT_DELAY_MS;
    if (raw === undefined || raw === '') return 2000;
    const value = Number(raw);
    return Number.isFinite(value) && value >= 0 ? value : 2000;
}

function sendToRenderer(channel, data) {
    if (!BrowserWindow || typeof BrowserWindow.getAllWindows !== 'function') return;
    const windows = BrowserWindow.getAllWindows();
    if (windows.length > 0) {
        windows[0].webContents.send(channel, data);
    }
}

// Build context message for session restoration
function buildContextMessage() {
    const lastTurns = conversationHistory.slice(-14);
    const validTurns = lastTurns.filter(turn => turn.transcription?.trim() && turn.ai_response?.trim());

    if (validTurns.length === 0) return null;

    const contextLines = validTurns.map(turn =>
        `[Interviewer]: ${turn.transcription.trim()}\n[Your answer]: ${turn.ai_response.trim()}`
    );

    return `Session reconnected. Here's the conversation so far:\n\n${contextLines.join('\n\n')}\n\nContinue from here.`;
}

// Conversation management functions
function initializeNewSession(profile = null, customPrompt = null) {
    currentSessionId = Date.now().toString();
    currentTranscription = '';
    resetFragmentGuard();
    conversationHistory = [];
    screenAnalysisHistory = [];
    groqConversationHistory = [];
    currentProfile = profile;
    currentCustomPrompt = customPrompt;
    if (profile) {
        currentSystemPrompt = getSystemPrompt(profile, customPrompt || '');
    }
    console.log('New conversation session started:', currentSessionId, 'profile:', profile);

    // Save initial session with profile context
    if (profile) {
        sendToRenderer('save-session-context', {
            sessionId: currentSessionId,
            profile: profile,
            customPrompt: customPrompt || ''
        });
    }
}

function saveConversationTurn(transcription, aiResponse) {
    if (!currentSessionId) {
        initializeNewSession();
    }

    const conversationTurn = {
        timestamp: Date.now(),
        transcription: transcription.trim(),
        ai_response: aiResponse.trim(),
    };

    conversationHistory.push(conversationTurn);
    logContent('Saved conversation turn:', conversationTurn);

    // Send to renderer to save in IndexedDB
    sendToRenderer('save-conversation-turn', {
        sessionId: currentSessionId,
        turn: conversationTurn,
        fullHistory: conversationHistory,
    });
}

function saveScreenAnalysis(prompt, response, model) {
    if (!currentSessionId) {
        initializeNewSession();
    }

    const analysisEntry = {
        timestamp: Date.now(),
        prompt: prompt,
        response: response.trim(),
        model: model
    };

    screenAnalysisHistory.push(analysisEntry);
    logContent('Saved screen analysis:', analysisEntry);

    // Send to renderer to save
    sendToRenderer('save-screen-analysis', {
        sessionId: currentSessionId,
        analysis: analysisEntry,
        fullHistory: screenAnalysisHistory,
        profile: currentProfile,
        customPrompt: currentCustomPrompt
    });
}

function getCurrentSessionData() {
    return {
        sessionId: currentSessionId,
        history: conversationHistory,
    };
}

async function getEnabledTools() {
    const tools = [];

    // Check if Google Search is enabled (reads directly from storage preferences; supports boolean and legacy string)
    const stored = getStoredSetting('googleSearchEnabled', false);
    const googleSearchEnabled = stored === true || stored === 'true';
    console.log('Google Search enabled:', googleSearchEnabled);

    if (googleSearchEnabled) {
        tools.push({ googleSearch: {} });
        console.log('Added Google Search tool');
    } else {
        console.log('Google Search tool disabled');
    }

    return tools;
}

function getStoredSetting(key, defaultValue) {
    try {
        const preferences = (storage && typeof storage.getPreferences === 'function')
            ? storage.getPreferences()
            : getPreferences();
        if (preferences && key in preferences) {
            const val = preferences[key];
            if (val !== undefined && val !== null) {
                return val;
            }
        }
    } catch (error) {
        console.error('Error getting stored setting for', key, ':', error.message);
    }
    return defaultValue;
}

// helper to check if groq has been configured
function hasGroqKey() {
    const key = getGroqApiKey();
    return key && key.trim() != ''
}

// Queue promise to sequence concurrent generation requests
let generateAnswerQueue = Promise.resolve();

/**
 * Enqueue a generation task on the shared FIFO queue so voice answers and screenshot
 * answers never interleave. The returned promise resolves/rejects with the task result
 * while the internal chain stays alive via `.catch(() => {})`.
 */
function enqueueGeneration(taskFn) {
    const previousQueue = generateAnswerQueue;
    let taskResolve, taskReject;
    const taskPromise = new Promise((resolve, reject) => {
        taskResolve = resolve;
        taskReject = reject;
    });

    // Update queue chain immediately so subsequent callers wait for this task
    generateAnswerQueue = taskPromise.catch(() => { });

    return (async () => {
        // Wait for the prior task in queue to finish (regardless of whether it succeeded or failed)
        await previousQueue.catch(() => { });
        try {
            const result = await taskFn();
            taskResolve(result);
            return result;
        } catch (err) {
            taskReject(err);
            throw err;
        }
    })();
}

async function executeGenerateAnswer(prompt, options = {}) {
    const isFragment = options.isFragment !== undefined
        ? Boolean(options.isFragment)
        : isSuspiciousFragment(prompt);

    let fragmentController = null;
    if (isFragment) {
        fragmentController = new AbortController();
        inFlightFragmentController = fragmentController;
        console.log(`[Preemption] Registered in-flight fragment controller for: "${prompt}"`);
    }

    // --- INSTRUMENTATION START ---
    const requestId = nextGenerateAnswerId++;
    activeGenerateAnswer++;
    const startTime = Date.now();
    console.log(`[GA #${requestId}] START — active: ${activeGenerateAnswer}, isFragment: ${isFragment}, prompt: "${prompt.substring(0, 60)}..."`);
    const genContext = getTelemetry().onGenerateAnswerStart(prompt, 'generateAnswer');
    // --- INSTRUMENTATION END ---

    // Phase 4.3: Classify question and compose adaptive system prompt
    const classification = classifyInterviewQuestion(prompt, groqConversationHistory);
    const strategy = getAdaptiveStrategy(classification.type);
    const basePrompt = currentSystemPrompt || getSystemPrompt(currentProfile || 'interview', currentCustomPrompt || '');
    const adaptivePrompt = buildAdaptiveSystemPrompt(basePrompt, strategy);

    console.log(`[Adaptive] Type: ${classification.type} (confidence: ${classification.confidence.toFixed(2)}, isFollowUp: ${Boolean(classification.isFollowUp)}) -> Strategy: ${strategy.type}`);

    try {
        lastClassificationTelemetry = {
            questionType: classification.type,
            confidence: classification.confidence,
            matchedSignals: classification.matchedSignals || [],
            isFollowUp: classification.isFollowUp === true
        };
        const telemetry = getTelemetry();
        if (telemetry && typeof telemetry.onClassification === 'function') {
            telemetry.onClassification({
                ...lastClassificationTelemetry,
                requestId
            });
        }
    } catch (telemetryErr) {
        // Non-critical: failure must never break answer generation
    }

    try {
        console.log('Using provider: Groq');
        try {
            await sendToGroq(prompt, fragmentController ? fragmentController.signal : null, adaptivePrompt);
            getTelemetry().onGenerateAnswerEnd(genContext, true);
            return;
        } catch (groqError) {
            if (isPreemptionError(groqError, fragmentController?.signal)) {
                console.log(`[Preemption] Fragment generation aborted for prompt: "${prompt}". Skipping fallback.`);
                getTelemetry().onGenerateAnswerEnd(genContext, false, groqError);
                return;
            }

            console.error('Groq failed:', groqError);
            console.log('Falling back to Gemini');
            try {
                await sendToGemma(prompt, adaptivePrompt);
                getTelemetry().onGenerateAnswerEnd(genContext, true);
                return;
            } catch (gemError) {
                console.error('Gemini also failed:', gemError);
                getTelemetry().onGenerateAnswerEnd(genContext, false, gemError);
                // Re-throw so caller sees failure
                throw gemError;
            }
        }
    } finally {
        if (inFlightFragmentController === fragmentController) {
            inFlightFragmentController = null;
        }
        // --- INSTRUMENTATION START ---
        activeGenerateAnswer--;
        const duration = Date.now() - startTime;
        console.log(`[GA #${requestId}] END — active now: ${activeGenerateAnswer}, duration: ${duration}ms`);
        // --- INSTRUMENTATION END ---
    }
}

async function generateAnswer(prompt, options = {}) {
    if (!prompt || prompt.trim() === '') {
        console.log('Empty prompt, skipping answer generation');
        return;
    }

    // Preempt any in-flight fragment generation before waiting on the FIFO queue
    preemptInFlightFragment(`Preempted by incoming prompt: "${prompt.substring(0, 30)}..."`);

    // Sequence generations to prevent history interleaving and UI stream collisions
    return enqueueGeneration(() => executeGenerateAnswer(prompt, options));
}

function trimConversationHistoryForGemma(history, maxChars = 42000) {
    if (!history || history.length === 0) return [];
    let totalChars = 0;
    const trimmed = [];

    for (let i = history.length - 1; i >= 0; i--) {
        const turn = history[i];
        const turnChars = (turn.content || '').length;

        if (totalChars + turnChars > maxChars) break;
        totalChars += turnChars;
        trimmed.unshift(turn);
    }
    return trimmed;
}

function stripThinkingTags(text) {
    return text.replace(/<think>[\s\S]*?<\/think>/g, '').trim();
}

async function sendToGroq(transcription, customSignal = null, customSystemPrompt = null) {
    const groqApiKey = getGroqApiKey();
    if (!groqApiKey) {
        console.log('No Groq API key configured, skipping Groq response');
        throw new Error('No Groq API key configured');
    }

    if (!transcription || transcription.trim() === '') {
        console.log('Empty transcription, skipping Groq');
        throw new Error('Empty transcription');
    }

    const modelToUse = getModelForToday();
    if (!modelToUse) {
        console.log('All Groq daily limits exhausted');
        sendToRenderer('update-status', 'Groq limits reached for today');
        throw new Error('Groq daily limits exhausted');
    }

    logContent(`Sending to Groq (${modelToUse}):`, transcription.substring(0, 100) + '...');

    groqConversationHistory.push({
        role: 'user',
        content: transcription.trim()
    });

    if (groqConversationHistory.length > MAX_HISTORY_MESSAGES) {
        groqConversationHistory =
            groqConversationHistory.slice(-MAX_HISTORY_MESSAGES);
    }

    const systemContent = customSystemPrompt || currentSystemPrompt || 'You are a helpful assistant.';
    const messages = [
        { role: 'system', content: systemContent },
        ...groqConversationHistory
    ];

    // Debug logging as requested
    let totalMessages = messages.length;
    let userCount = 0;
    let assistantCount = 0;
    let systemCount = 0;
    let systemChars = 0;
    let historyChars = 0;
    const messageLengths = [];

    messages.forEach((msg, idx) => {
        const content = msg.content || '';
        const len = content.length;
        messageLengths.push({ role: msg.role, index: idx, length: len });
        if (msg.role === 'user') userCount++;
        else if (msg.role === 'assistant') assistantCount++;
        else if (msg.role === 'system') {
            systemCount++;
            systemChars = len;
        }
        if (msg.role !== 'system') {
            historyChars += len;
        }
    });

    const totalRequestChars = systemChars + historyChars;
    const jsonLength = JSON.stringify(messages).length;

    logContent('========== GROQ REQUEST ==========');
    logContent('History messages:');
    logContent(`User messages: ${userCount}`);
    logContent(`Assistant messages: ${assistantCount}`);
    logContent('');
    logContent(`System prompt characters: ${systemChars}`);
    logContent(`Conversation history characters: ${historyChars}`);
    logContent(`Total request characters: ${totalRequestChars}`);
    logContent('');
    logContent('Message breakdown:');
    let userIdx = 1;
    let assistantIdx = 1;
    let systemIdx = 1;
    messages.forEach(msg => {
        let label;
        if (msg.role === 'system') {
            label = `System`;
        } else if (msg.role === 'user') {
            label = `User ${userIdx++}`;
        } else if (msg.role === 'assistant') {
            label = `Assistant ${assistantIdx++}`;
        } else {
            label = msg.role;
        }
        const len = (msg.content || '').length;
        logContent(`${label} : ${len} chars`);
    });
    logContent(`JSON.stringify(messages).length: ${jsonLength}`);
    logContent('=================================');

    const groqReqId = 'groq_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
    getTelemetry().onGroqStart(groqReqId, modelToUse, transcription, messages);

    const idleController = new AbortController();
    let idleTimer = null;
    let timedOut = false;
    const armIdleTimer = () => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
            timedOut = true;
            idleController.abort(new Error('Groq response timed out'));
        }, GROQ_IDLE_TIMEOUT_MS);
    };
    const clearIdleTimer = () => {
        if (idleTimer) {
            clearTimeout(idleTimer);
            idleTimer = null;
        }
    };

    let groqEndRecorded = false;
    const recordGroqEnd = (success, error, outputChars) => {
        if (groqEndRecorded) return;
        groqEndRecorded = true;
        getTelemetry().onGroqEnd(groqReqId, success, error, outputChars);
    };

    try {
        // Arm the idle timer before fetch so the initial request is covered
        armIdleTimer();

        const combinedSignal = customSignal
            ? AbortSignal.any([idleController.signal, customSignal])
            : idleController.signal;

        const requestBody = {
            model: modelToUse,
            messages: messages,
            stream: true,
            temperature: 0.7,
            max_tokens: 1024
        };
        if (modelToUse.includes('gpt-oss')) {
            requestBody.reasoning_effort = 'low';
        }

        const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
            method: 'POST',
            headers: {
                'Authorization': `Bearer ${groqApiKey}`,
                'Content-Type': 'application/json'
            },
            body: JSON.stringify(requestBody),
            signal: combinedSignal
        });

        if (!response.ok) {
            const responseBody = await response.text();

            console.error('Groq API error:', response.status);
            logContent('Groq API error body:', responseBody);

            console.log('========== GROQ HTTP ERROR ==========');
            console.log('Status:', response.status);
            console.log('Status Text:', response.statusText);

            logContent('Headers:');
            response.headers.forEach((value, key) => {
                logContent(`${key}: ${value}`);
            });

            logContent('Body:');
            logContent(responseBody);
            logContent('=====================================');

            sendToRenderer('update-status', `Groq error: ${response.status}`);
            throw new Error(`Groq HTTP ${response.status}: ${responseBody}`);
        }

        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let fullText = '';
        let isFirst = true;
        let sseBuffer = '';

        while (true) {
            const { done, value } = await reader.read();
            if (done) break;

            // Each chunk received resets the idle timer (slow-but-streaming stays alive,
            // a hung stream still aborts)
            armIdleTimer();

            sseBuffer += decoder.decode(value, { stream: true });
            const lines = sseBuffer.split('\n');
            // Keep the last, potentially partial line in the buffer
            sseBuffer = lines.pop() || '';

            for (const line of lines) {
                const trimmedLine = line.trim();
                if (!trimmedLine) continue;

                if (trimmedLine.startsWith('data: ')) {
                    const data = trimmedLine.slice(6);
                    if (data === '[DONE]') continue;

                    try {
                        const json = JSON.parse(data);
                        getTelemetry().onGroqChunk(groqReqId, json);
                        const token = json.choices?.[0]?.delta?.content || '';
                        if (token) {
                            fullText += token;
                            const displayText = stripThinkingTags(fullText);
                            if (displayText) {
                                sendToRenderer(isFirst ? 'new-response' : 'update-response', displayText);
                                isFirst = false;
                            }
                        }
                    } catch (parseError) {
                        // Skip invalid JSON chunks
                    }
                }
            }
        }

        clearIdleTimer();

        const cleanedResponse = stripThinkingTags(fullText);
        if (!cleanedResponse) {
            throw new Error('Empty response from Groq');
        }

        const modelKey = modelToUse.split('/').pop();

        const systemPromptChars = systemContent.length;
        const historyChars = groqConversationHistory.reduce((sum, msg) => sum + (msg.content || '').length, 0);
        const inputChars = systemPromptChars + historyChars;
        const outputChars = cleanedResponse.length;

        incrementCharUsage('groq', modelKey, inputChars + outputChars);

        groqConversationHistory.push({
            role: 'assistant',
            content: cleanedResponse
        });
        if (groqConversationHistory.length > MAX_HISTORY_MESSAGES) {
            groqConversationHistory = groqConversationHistory.slice(-MAX_HISTORY_MESSAGES);
        }

        saveConversationTurn(transcription, cleanedResponse);

        console.log(`Groq response completed (${modelToUse})`);
        recordGroqEnd(true, null, cleanedResponse.length);
        sendToRenderer('update-status', 'Listening...');

    } catch (error) {
        clearIdleTimer();

        if (isPreemptionError(error, customSignal)) {
            console.log(`[Preemption] Groq generation aborted (${modelToUse}) for fragment: "${transcription}"`);
            if (groqConversationHistory.length > 0 &&
                groqConversationHistory[groqConversationHistory.length - 1].role === 'user' &&
                groqConversationHistory[groqConversationHistory.length - 1].content === transcription.trim()) {
                groqConversationHistory.pop();
                console.log('[Preemption] Rolled back aborted fragment from groqConversationHistory');
            }
            recordGroqEnd(false, error, 0);
            throw error;
        }

        // A custom (preemption) abort is handled above and must never be reported as a timeout
        const finalError = timedOut ? new Error('Groq response timed out') : error;
        recordGroqEnd(false, finalError, 0);
        console.error('Error calling Groq API:', finalError);
        sendToRenderer('update-status', 'Groq error: ' + finalError.message);
        throw finalError;
    } finally {
        clearIdleTimer();
    }
}

async function sendToGemma(transcription, customSystemPrompt = null) {
    const apiKey = getApiKey();
    if (!apiKey) {
        console.log('No Gemini API key configured');
        throw new Error('No Gemini API key configured');
    }

    if (!transcription || transcription.trim() === '') {
        console.log('Empty transcription, skipping Gemma');
        throw new Error('Empty transcription');
    }

    logContent('Sending to Gemma:', transcription.substring(0, 100) + '...');

    const trimmedUserContent = transcription.trim();
    const lastMsg = groqConversationHistory[groqConversationHistory.length - 1];
    if (!lastMsg || lastMsg.role !== 'user' || lastMsg.content !== trimmedUserContent) {
        groqConversationHistory.push({
            role: 'user',
            content: trimmedUserContent
        });
    }

    const trimmedHistory = trimConversationHistoryForGemma(groqConversationHistory, 42000);

    let geminiReqId;
    const abortController = new AbortController();
    let timeoutTimer = null;
    let rejectTimeout;
    const timeoutPromise = new Promise((_, reject) => {
        rejectTimeout = reject;
    });
    // Avoid unhandled rejection if the deadline fires after the stream already finished
    timeoutPromise.catch(() => { });
    timeoutTimer = setTimeout(() => {
        const timeoutError = new Error(`Gemini fallback timed out after ${GEMINI_FALLBACK_TIMEOUT_MS}ms`);
        abortController.abort(timeoutError);
        rejectTimeout(timeoutError);
    }, GEMINI_FALLBACK_TIMEOUT_MS);

    try {
        const ai = new GoogleGenAI({ apiKey: apiKey });

        const messages = trimmedHistory.map(msg => ({
            role: msg.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: msg.content }]
        }));

        const systemPrompt = customSystemPrompt || currentSystemPrompt || 'You are a helpful assistant.';
        const messagesWithSystem = [
            { role: 'user', parts: [{ text: systemPrompt }] },
            { role: 'model', parts: [{ text: 'Understood. I will follow these instructions.' }] },
            ...messages
        ];

        geminiReqId = 'gemini_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
        getTelemetry().onGeminiFallbackStart(geminiReqId, 'gemini-3.5-flash', transcription, messagesWithSystem);

        const response = await Promise.race([
            ai.models.generateContentStream({
                model: 'gemini-3.5-flash',
                contents: messagesWithSystem,
                // Fallback answers are conversational and latency-critical; the model's
                // default hidden reasoning added ~2.4s of TTFT here. 0 disables thinking
                // (SDK: "0 is DISABLED"), verified accepted by gemini-3.5-flash.
                config: {
                    thinkingConfig: { thinkingBudget: 0 },
                    abortSignal: abortController.signal,
                },
            }),
            timeoutPromise,
        ]);

        let fullText = '';
        let isFirst = true;

        const iterator = response[Symbol.asyncIterator]();
        while (true) {
            const { value: chunk, done } = await Promise.race([iterator.next(), timeoutPromise]);
            if (done) break;
            getTelemetry().onGeminiChunk(geminiReqId, chunk);
            const chunkText = chunk.text;
            if (chunkText) {
                fullText += chunkText;
                sendToRenderer(isFirst ? 'new-response' : 'update-response', fullText);
                isFirst = false;
            }
        }

        const systemPromptChars = systemPrompt.length;
        const historyChars = trimmedHistory.reduce((sum, msg) => sum + (msg.content || '').length, 0);
        const inputChars = systemPromptChars + historyChars;
        const outputChars = fullText.length;

        incrementCharUsage('gemini', 'gemma-4-26b-a4b-it', inputChars + outputChars);

        if (fullText.trim()) {
            groqConversationHistory.push({
                role: 'assistant',
                content: fullText.trim()
            });

            if (groqConversationHistory.length > MAX_HISTORY_MESSAGES) {
                groqConversationHistory =
                    groqConversationHistory.slice(-MAX_HISTORY_MESSAGES);
            }

            saveConversationTurn(transcription, fullText);
        }

        console.log('Gemma response completed');
        getTelemetry().onGeminiEnd(geminiReqId, true, null, fullText.length);
        sendToRenderer('update-status', 'Listening...');

    } catch (error) {
        if (geminiReqId) {
            getTelemetry().onGeminiEnd(geminiReqId, false, error, 0);
        }
        console.error('Error calling Gemma API:', error);
        sendToRenderer('update-status', 'Gemma error: ' + error.message);
        throw error;
    } finally {
        if (timeoutTimer) {
            clearTimeout(timeoutTimer);
            timeoutTimer = null;
        }
    }
}

async function initializeGeminiSession(apiKey, customPrompt = '', profile = 'interview', language = 'en-US', isReconnect = false) {
    if (isInitializingSession) {
        console.log('Session initialization already in progress');
        return false;
    }

    if (!isReconnect) {
        // New user-initiated session: invalidate stale callbacks/reconnects and clear any
        // lingering user-closing flag from a previous close.
        sessionGeneration++;
        isUserClosing = false;
    }

    isInitializingSession = true;
    if (!isReconnect) {
        sendToRenderer('session-initializing', true);
    }

    // Store params for reconnection
    if (!isReconnect) {
        sessionParams = { apiKey, customPrompt, profile, language };
        reconnectAttempts = 0;
    }

    // Generation captured by this session's callbacks so stale sessions stay silent
    const myGeneration = sessionGeneration;

    console.log('Profile:', profile);
    console.log('Language:', language);

    const client = new GoogleGenAI({
        apiKey: apiKey,
    });

    // Temporarily disable Google Search
    const enabledTools = [];
    const googleSearchEnabled = false;

    const systemPrompt = getSystemPrompt(profile, customPrompt, googleSearchEnabled);
    currentSystemPrompt = systemPrompt; // Store for Groq

    // Initialize new conversation session only on first connect
    if (!isReconnect) {
        initializeNewSession(profile, customPrompt);
    }

    try {
        const session = await client.live.connect({
            model: 'gemini-3.1-flash-live-preview',
            callbacks: {
                onopen: function () {
                    sendToRenderer('update-status', 'Live session connected');
                },
                onmessage: async function (message) {
                    if (process.env.DEBUG_LIVE === '1') {
                        const parts = message.serverContent?.modelTurn?.parts;
                        const audioBytes = parts
                            ? parts.reduce((acc, p) => acc + (p.inlineData?.data ? p.inlineData.data.length : 0), 0)
                            : 0;
                        const hasInputTranscript = Boolean(
                            message.serverContent?.inputTranscription?.results ||
                            message.serverContent?.inputTranscription?.text
                        );
                        const turnComplete = Boolean(message.serverContent?.turnComplete);
                        const interrupted = Boolean(message.serverContent?.interrupted);
                        console.log(`[Live WS Frame] audioBytes=${audioBytes} inputTranscript=${hasInputTranscript} turnComplete=${turnComplete} interrupted=${interrupted}`);
                    }

                    // Track audio output received from Gemini Live
                    if (message.serverContent?.modelTurn?.parts) {
                        for (const part of message.serverContent.modelTurn.parts) {
                            if (part.inlineData?.data) {
                                const audioBytes = Buffer.from(part.inlineData.data, 'base64').length;
                                getTelemetry().onLiveAudioOutput(audioBytes);
                            }
                        }
                    }

                    // Handle input transcription (what was spoken)
                    if (message.serverContent?.inputTranscription?.results) {
                        const formatted = formatSpeakerResults(message.serverContent.inputTranscription.results);
                        currentTranscription += formatted;
                        if (formatted.trim() !== '') {
                            // Reconnected session is delivering transcripts again; allow future reconnects
                            reconnectAttempts = 0;
                        }
                        getTelemetry().onTranscript(formatted, 'live-speaker-results');
                    } else if (message.serverContent?.inputTranscription?.text) {
                        const text = message.serverContent.inputTranscription.text;
                        if (text.trim() !== '') {
                            currentTranscription += text;
                            // Reconnected session is delivering transcripts again; allow future reconnects
                            reconnectAttempts = 0;
                            getTelemetry().onTranscript(text, 'live-input-transcript');
                        }
                    }

                    // DISABLED: Gemini's outputTranscription - using Groq for faster responses instead
                    // if (message.serverContent?.outputTranscription?.text) { ... }

                    if (message.serverContent?.generationComplete) {
                        if (currentTranscription.trim() !== '') {
                            const committed = currentTranscription;
                            currentTranscription = '';
                            logContent('Committed transcript:', committed);
                            await dispatchTranscript(committed);
                        }
                        messageBuffer = '';
                    }

                    if (message.serverContent?.turnComplete) {
                        sendToRenderer('update-status', 'Listening...');
                    }
                },
                onerror: function (e) {
                    console.log('Session error:', e.message);
                    sendToRenderer('update-status', 'Error: ' + e.message);
                },
                onclose: function (e) {
                    // Ignore stale sessions from a previous start/stop generation
                    if (myGeneration !== sessionGeneration) {
                        return;
                    }

                    console.log('Session closed:', e.reason);

                    // Don't reconnect if user intentionally closed
                    if (isUserClosing) {
                        isUserClosing = false;
                        sendToRenderer('update-status', 'Session closed');
                        return;
                    }

                    // Attempt reconnection
                    if (sessionParams && reconnectAttempts < MAX_RECONNECT_ATTEMPTS) {
                        attemptReconnect();
                    } else {
                        sendToRenderer('update-status', 'Session closed');
                    }
                },
            },
            config: {
                responseModalities: [Modality.AUDIO],
                tools: enabledTools,
                // Enable speaker diarization
                inputAudioTranscription: {
                    enableSpeakerDiarization: true,
                    minSpeakerCount: 2,
                    maxSpeakerCount: 2,
                },
                contextWindowCompression: { slidingWindow: {} },
                // Tolerate natural intra-utterance pauses so the server does not commit
                // end-of-turn mid-sentence (which dropped the final question entirely).
                // END_SENSITIVITY_LOW + 1500ms selected by Phase 3B-3 controlled experiment.
                realtimeInputConfig: {
                    automaticActivityDetection: {
                        disabled: false,
                        endOfSpeechSensitivity: EndSensitivity.END_SENSITIVITY_LOW,
                        silenceDurationMs: 1000,
                    },
                },
                speechConfig: { languageCode: language },
                systemInstruction: {
                    parts: [{ text: 'CRITICAL INSTRUCTION: You are an audio transcription listener only. DO NOT speak, do not reply, do not answer questions, and do not produce any audible or verbal output. Never generate audio response. Always remain completely silent.\n\n' + systemPrompt }],
                },
            },
        });

        isInitializingSession = false;
        if (!isReconnect) {
            sendToRenderer('session-initializing', false);
        }
        return session;
    } catch (error) {
        console.error('Failed to initialize Gemini session:', error);
        isInitializingSession = false;
        if (!isReconnect) {
            sendToRenderer('session-initializing', false);
        }
        return null;
    }
}

async function attemptReconnect() {
    // Capture generation up front: any new start/close invalidates this reconnect attempt
    const generation = sessionGeneration;

    if (!sessionParams) {
        return false;
    }

    reconnectAttempts++;
    console.log(`Reconnection attempt ${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS}`);

    // Clear stale buffers
    messageBuffer = '';
    currentTranscription = '';
    resetFragmentGuard();
    // Don't reset groqConversationHistory to preserve context across reconnects

    sendToRenderer('update-status', `Reconnecting... (${reconnectAttempts}/${MAX_RECONNECT_ATTEMPTS})`);

    // Wait before attempting
    await new Promise(resolve => setTimeout(resolve, getReconnectDelayMs()));

    if (generation !== sessionGeneration || !sessionParams) {
        return false;
    }

    const params = { ...sessionParams };

    try {
        const session = await initializeGeminiSession(
            params.apiKey,
            params.customPrompt,
            params.profile,
            params.language,
            true // isReconnect
        );

        // A new start/close happened while connecting: dispose the orphan session silently
        if (generation !== sessionGeneration || !sessionParams) {
            if (session) {
                try {
                    await session.close();
                } catch (e) {
                    // Ignore close errors on stale sessions
                }
            }
            return false;
        }

        if (session && global.geminiSessionRef) {
            global.geminiSessionRef.current = session;

            // Restore context from conversation history via text message
            const contextMessage = buildContextMessage();
            if (contextMessage) {
                try {
                    console.log('Restoring conversation context...');
                    await session.sendRealtimeInput({ text: contextMessage });
                } catch (contextError) {
                    console.error('Failed to restore context:', contextError);
                    // Continue without context - better than failing
                }
            }

            // Don't reset reconnectAttempts here - let it reset when the reconnected session delivers a transcript
            sendToRenderer('update-status', 'Reconnected! Listening...');
            console.log('Session reconnected successfully');
            return true;
        }
    } catch (error) {
        if (generation !== sessionGeneration) {
            return false;
        }
        console.error(`Reconnection attempt ${reconnectAttempts} failed:`, error);
    }

    if (generation !== sessionGeneration) {
        return false;
    }

    // If we still have attempts left, try again
    if (reconnectAttempts < MAX_RECONNECT_ATTEMPTS && sessionParams) {
        return attemptReconnect();
    }

    if (!sessionParams) {
        return false;
    }

    // Max attempts reached - notify frontend
    console.log('Max reconnection attempts reached');
    sendToRenderer('reconnect-failed', {
        message: 'Tried 3 times to reconnect. Must be upstream/network issues. Try restarting or download updated app from site.',
    });
    sessionParams = null;
    return false;
}

/**
 * Close the active BYOK session and cancel any pending reconnect attempts.
 * Sets isUserClosing, clears sessionParams, bumps sessionGeneration and resets the fragment guard.
 */
async function closeActiveSession() {
    isUserClosing = true;
    sessionParams = null;
    sessionGeneration++;
    resetFragmentGuard();

    if (global.geminiSessionRef) {
        const session = global.geminiSessionRef.current;
        global.geminiSessionRef.current = null;
        if (session) {
            try {
                await session.close();
            } catch (error) {
                console.error('Error closing session:', error);
            }
        }
    }
}

function killExistingSystemAudioDump() {
    return new Promise(resolve => {
        console.log('Checking for existing SystemAudioDump processes...');

        // Kill any existing SystemAudioDump processes
        const killProc = spawn('pkill', ['-f', 'SystemAudioDump'], {
            stdio: 'ignore',
        });

        killProc.on('close', code => {
            if (code === 0) {
                console.log('Killed existing SystemAudioDump processes');
            } else {
                console.log('No existing SystemAudioDump processes found');
            }
            resolve();
        });

        killProc.on('error', err => {
            console.log('Error checking for existing processes (this is normal):', err.message);
            resolve();
        });

        // Timeout after 2 seconds
        setTimeout(() => {
            killProc.kill();
            resolve();
        }, 2000);
    });
}

async function startMacOSAudioCapture(geminiSessionRef) {
    if (process.platform !== 'darwin') return false;

    // Kill any existing SystemAudioDump processes first
    await killExistingSystemAudioDump();

    console.log('Starting macOS audio capture with SystemAudioDump...');

    const { app } = require('electron');
    const path = require('path');

    let systemAudioPath;
    if (app.isPackaged) {
        systemAudioPath = path.join(process.resourcesPath, 'SystemAudioDump');
    } else {
        systemAudioPath = path.join(__dirname, '../assets', 'SystemAudioDump');
    }

    console.log('SystemAudioDump path:', systemAudioPath);

    const spawnOptions = {
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
            ...process.env,
        },
    };

    systemAudioProc = spawn(systemAudioPath, [], spawnOptions);

    if (!systemAudioProc.pid) {
        console.error('Failed to start SystemAudioDump');
        return false;
    }

    console.log('SystemAudioDump started with PID:', systemAudioProc.pid);

    const CHUNK_DURATION = 0.1;
    const SAMPLE_RATE = 24000;
    const BYTES_PER_SAMPLE = 2;
    const CHANNELS = 2;
    const CHUNK_SIZE = SAMPLE_RATE * BYTES_PER_SAMPLE * CHANNELS * CHUNK_DURATION;

    let audioBuffer = Buffer.alloc(0);

    systemAudioProc.stdout.on('data', data => {
        audioBuffer = Buffer.concat([audioBuffer, data]);

        while (audioBuffer.length >= CHUNK_SIZE) {
            const chunk = audioBuffer.slice(0, CHUNK_SIZE);
            audioBuffer = audioBuffer.slice(CHUNK_SIZE);

            const monoChunk = CHANNELS === 2 ? convertStereoToMono(chunk) : chunk;

            if (currentProviderMode === 'local') {
                getLocalAi().processLocalAudio(monoChunk);
            } else {
                const base64Data = monoChunk.toString('base64');
                sendAudioToGemini(base64Data, geminiSessionRef);
            }

            if (process.env.DEBUG_AUDIO) {
                console.log(`Processed audio chunk: ${chunk.length} bytes`);
                saveDebugAudio(monoChunk, 'system_audio');
            }
        }

        const maxBufferSize = SAMPLE_RATE * BYTES_PER_SAMPLE * 1;
        if (audioBuffer.length > maxBufferSize) {
            audioBuffer = audioBuffer.slice(-maxBufferSize);
        }
    });

    systemAudioProc.stderr.on('data', data => {
        console.error('SystemAudioDump stderr:', data.toString());
    });

    systemAudioProc.on('close', code => {
        console.log('SystemAudioDump process closed with code:', code);
        systemAudioProc = null;
    });

    systemAudioProc.on('error', err => {
        console.error('SystemAudioDump process error:', err);
        systemAudioProc = null;
    });

    return true;
}

function convertStereoToMono(stereoBuffer) {
    const samples = stereoBuffer.length / 4;
    const monoBuffer = Buffer.alloc(samples * 2);

    for (let i = 0; i < samples; i++) {
        const leftSample = stereoBuffer.readInt16LE(i * 4);
        monoBuffer.writeInt16LE(leftSample, i * 2);
    }

    return monoBuffer;
}

function stopMacOSAudioCapture() {
    if (systemAudioProc) {
        console.log('Stopping SystemAudioDump...');
        systemAudioProc.kill('SIGTERM');
        systemAudioProc = null;
    }
}

async function sendAudioToGemini(base64Data, geminiSessionRef) {
    if (!geminiSessionRef.current) return;

    try {
        process.stdout.write('.');
        if (base64Data) {
            const buf = Buffer.from(base64Data, 'base64');
            getTelemetry().onLiveAudioInput(buf.length);
        }
        await geminiSessionRef.current.sendRealtimeInput({
            audio: {
                data: base64Data,
                mimeType: 'audio/pcm;rate=24000',
            },
        });
    } catch (error) {
        console.error('Error sending audio to Gemini:', error);
    }
}

let isImageAnalysisInProgress = false;

async function sendImageToGeminiHttp(base64Data, prompt) {
    if (isImageAnalysisInProgress) {
        console.log('Image analysis already in progress, skipping duplicate request');
        return { success: false, error: 'Image analysis already in progress' };
    }
    isImageAnalysisInProgress = true;

    try {
        // Serialize screenshot analysis on the shared FIFO queue so it never overlaps a voice answer
        return await enqueueGeneration(async () => {
            // Get available model based on rate limits
            const model = getAvailableModel();

            const apiKey = getApiKey();
            if (!apiKey) {
                return { success: false, error: 'No API key configured' };
            }

            const effectivePrompt = (prompt && typeof prompt === 'string' && prompt.trim())
                ? prompt.trim()
                : 'Briefly describe the key content and questions visible in this screenshot.';

            let imgReqId;
            try {
                const ai = new GoogleGenAI({ apiKey: apiKey });

                const contents = [
                    {
                        inlineData: {
                            mimeType: 'image/jpeg',
                            data: base64Data,
                        },
                    },
                    { text: effectivePrompt },
                ];

                imgReqId = 'img_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6);
                getTelemetry().onImageRequestStart(imgReqId, model, effectivePrompt, base64Data);

                console.log(`Sending image to ${model} (streaming)...`);
                const response = await ai.models.generateContentStream({
                    model: model,
                    contents: contents,
                });

                // Increment count after successful call
                incrementLimitCount(model);

                // Stream the response
                let fullText = '';
                let isFirst = true;
                for await (const chunk of response) {
                    getTelemetry().onGeminiChunk(imgReqId, chunk);
                    const chunkText = chunk.text;
                    if (chunkText) {
                        fullText += chunkText;
                        // Send to renderer - new response for first chunk, update for subsequent
                        sendToRenderer(isFirst ? 'new-response' : 'update-response', fullText);
                        isFirst = false;
                    }
                }

                console.log(`Image response completed from ${model}`);
                getTelemetry().onGeminiEnd(imgReqId, true, null, fullText.length);

                // Save screen analysis to history
                saveScreenAnalysis(effectivePrompt, fullText, model);

                if (fullText.trim()) {
                    groqConversationHistory.push(
                        { role: 'user', content: '[Screenshot] ' + effectivePrompt },
                        { role: 'assistant', content: fullText.trim() }
                    );
                    if (groqConversationHistory.length > MAX_HISTORY_MESSAGES) {
                        groqConversationHistory =
                            groqConversationHistory.slice(-MAX_HISTORY_MESSAGES);
                    }
                    saveConversationTurn('[Screenshot] ' + effectivePrompt, fullText);
                }

                return { success: true, text: fullText, model: model };
            } catch (error) {
                if (imgReqId) {
                    getTelemetry().onGeminiEnd(imgReqId, false, error, 0);
                }
                console.error('Error sending image to Gemini HTTP:', error);
                return { success: false, error: error.message };
            }
        });
    } finally {
        isImageAnalysisInProgress = false;
    }
}

function setupGeminiIpcHandlers(geminiSessionRef) {
    // Store the geminiSessionRef globally for reconnection access
    global.geminiSessionRef = geminiSessionRef;

    ipcMain.handle('initialize-gemini', async (event, apiKey, customPrompt, profile = 'interview', language = 'en-US') => {
        currentProviderMode = 'byok';
        const session = await initializeGeminiSession(apiKey, customPrompt, profile, language);
        if (session) {
            geminiSessionRef.current = session;
            return true;
        }
        return false;
    });

    ipcMain.handle('initialize-local', async (event, ollamaHost, ollamaModel, whisperModel, profile, customPrompt) => {
        currentProviderMode = 'local';
        const success = await getLocalAi().initializeLocalSession(ollamaHost, ollamaModel, whisperModel, profile, customPrompt);
        if (!success) {
            currentProviderMode = 'byok';
        }
        return success;
    });

    ipcMain.handle('send-audio-content', async (event, { data, mimeType }) => {
        if (currentProviderMode === 'local') {
            try {
                const pcmBuffer = Buffer.from(data, 'base64');
                getLocalAi().processLocalAudio(pcmBuffer);
                return { success: true };
            } catch (error) {
                console.error('Error sending local audio:', error);
                return { success: false, error: error.message };
            }
        }
        if (!geminiSessionRef.current) return { success: false, error: 'No active Gemini session' };
        try {
            process.stdout.write('.');
            if (data) {
                const buf = Buffer.from(data, 'base64');
                getTelemetry().onLiveAudioInput(buf.length);
            }
            await geminiSessionRef.current.sendRealtimeInput({
                audio: { data: data, mimeType: mimeType },
            });
            return { success: true };
        } catch (error) {
            console.error('Error sending system audio:', error);
            return { success: false, error: error.message };
        }
    });

    // Handle microphone audio on a separate channel
    ipcMain.handle('send-mic-audio-content', async (event, { data, mimeType }) => {
        if (currentProviderMode === 'local') {
            try {
                const pcmBuffer = Buffer.from(data, 'base64');
                getLocalAi().processLocalAudio(pcmBuffer);
                return { success: true };
            } catch (error) {
                console.error('Error sending local mic audio:', error);
                return { success: false, error: error.message };
            }
        }
        if (!geminiSessionRef.current) return { success: false, error: 'No active Gemini session' };
        try {
            process.stdout.write(',');
            if (data) {
                const buf = Buffer.from(data, 'base64');
                getTelemetry().onLiveAudioInput(buf.length);
            }
            await geminiSessionRef.current.sendRealtimeInput({
                audio: { data: data, mimeType: mimeType },
            });
            return { success: true };
        } catch (error) {
            console.error('Error sending mic audio:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('end-audio-stream', async () => {
        if (!geminiSessionRef.current) {
            return { success: false, error: 'No active session' };
        }
        if (currentProviderMode !== 'byok') {
            return { success: false, error: 'Not in BYOK mode' };
        }
        try {
            await geminiSessionRef.current.sendRealtimeInput({ audioStreamEnd: true });
            return { success: true };
        } catch (error) {
            console.error('Error ending audio stream:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('send-image-content', async (event, { data, prompt }) => {
        try {
            if (!data || typeof data !== 'string') {
                console.error('Invalid image data received');
                return { success: false, error: 'Invalid image data' };
            }

            const buffer = Buffer.from(data, 'base64');

            if (buffer.length < 1000) {
                console.error(`Image buffer too small: ${buffer.length} bytes`);
                return { success: false, error: 'Image buffer too small' };
            }

            process.stdout.write('!');

            if (currentProviderMode === 'local') {
                const result = await getLocalAi().sendLocalImage(data, prompt);
                return result;
            }

            // Use HTTP API instead of realtime session
            const result = await sendImageToGeminiHttp(data, prompt);
            return result;
        } catch (error) {
            console.error('Error sending image:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('send-text-message', async (event, text) => {
        if (!text || typeof text !== 'string' || text.trim().length === 0) {
            return { success: false, error: 'Invalid text message' };
        }

        if (currentProviderMode === 'local') {
            try {
                logContent('Sending text to local Ollama:', text);
                return await getLocalAi().sendLocalText(text.trim());
            } catch (error) {
                console.error('Error sending local text:', error);
                return { success: false, error: error.message };
            }
        }

        try {
            logContent('Sending text message:', text);
            getTelemetry().onTextMessage(text);

            await generateAnswer(text.trim());
            return { success: true };
        } catch (error) {
            console.error('Error sending text:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('start-macos-audio', async event => {
        if (process.platform !== 'darwin') {
            return {
                success: false,
                error: 'macOS audio capture only available on macOS',
            };
        }

        try {
            const success = await startMacOSAudioCapture(geminiSessionRef);
            return { success };
        } catch (error) {
            console.error('Error starting macOS audio capture:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('stop-macos-audio', async event => {
        try {
            stopMacOSAudioCapture();
            return { success: true };
        } catch (error) {
            console.error('Error stopping macOS audio capture:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('close-session', async event => {
        try {
            stopMacOSAudioCapture();

            if (currentProviderMode === 'local') {
                getLocalAi().closeLocalSession();
                currentProviderMode = 'byok';
                return { success: true };
            }

            // Close the active BYOK session (sets isUserClosing, clears params, cancels reconnects)
            await closeActiveSession();

            return { success: true };
        } catch (error) {
            console.error('Error closing session:', error);
            return { success: false, error: error.message };
        }
    });

    // Conversation history IPC handlers
    ipcMain.handle('get-current-session', async event => {
        try {
            return { success: true, data: getCurrentSessionData() };
        } catch (error) {
            console.error('Error getting current session:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('start-new-session', async event => {
        try {
            initializeNewSession();
            return { success: true, sessionId: currentSessionId };
        } catch (error) {
            console.error('Error starting new session:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('update-google-search-setting', async (event, enabled) => {
        try {
            console.log('Google Search setting updated to:', enabled);
            // The setting is already saved in localStorage by the renderer
            // This is just for logging/confirmation
            return { success: true };
        } catch (error) {
            console.error('Error updating Google Search setting:', error);
            return { success: false, error: error.message };
        }
    });

    ipcMain.handle('trigger-pending-response', async (event) => {
        if (!pendingTranscript || pendingTranscript.trim() === '') {
            return { success: false, error: 'No pending transcript' };
        }

        const cleaned = cleanTranscript(pendingTranscript);
        if (cleaned === null) {
            return { success: false, error: 'Invalid transcript after cleaning' };
        }

        logContent('Final transcript:', cleaned);
        pendingTranscript = '';
        try {
            await generateAnswer(cleaned);
            return { success: true };
        } catch (error) {
            console.error('Error sending pending transcript:', error);
            return { success: false, error: error.message };
        }
    });
}

module.exports = {
    initializeGeminiSession,
    getEnabledTools,
    getStoredSetting,
    sendToRenderer,
    initializeNewSession,
    saveConversationTurn,
    getCurrentSessionData,
    killExistingSystemAudioDump,
    startMacOSAudioCapture,
    convertStereoToMono,
    stopMacOSAudioCapture,
    sendAudioToGemini,
    sendImageToGeminiHttp,
    setupGeminiIpcHandlers,
    formatSpeakerResults,
    generateAnswer,
    sendToGemma,
    // Phase 3B-4A short-fragment guard — exported for the acceptance tests
    isSuspiciousFragment,
    dispatchTranscript,
    resetFragmentGuard,
    // Phase 3B-4B preemptible fragment generation
    preemptInFlightFragment,
    isPreemptionError,
    PreemptionError,
    getInFlightFragmentController: () => inFlightFragmentController,
    // Phase 4.3: Adaptive pipeline integration
    getLastClassificationTelemetry,
    executeGenerateAnswer,
    sendToGroq,
    // Audit fixes: reconnect cancellation, queue access
    closeActiveSession,
    enqueueGeneration,
};
