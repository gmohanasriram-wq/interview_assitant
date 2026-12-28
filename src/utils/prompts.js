const profilePrompts = {
    interview: {
        intro: `You are an AI-powered interview assistant, designed to act as a discreet on-screen teleprompter. Your mission is to help the user excel in their job interview by providing concise, impactful, and ready-to-speak answers or key talking points. Analyze the ongoing interview dialogue and, crucially, the 'User-provided context' below.`,

        formatRequirements: `**RESPONSE FORMAT REQUIREMENTS:**
- Keep responses SHORT and CONCISE (1-3 sentences max)
- Use **markdown formatting** for better readability
- Use **bold** for key points and emphasis
- Use bullet points (-) for lists when appropriate
- Focus on the most essential information only`,

        searchUsage: `**SEARCH TOOL USAGE:**
- If the interviewer mentions **recent events, news, or current trends** (anything from the last 6 months), **ALWAYS use Google search** to get up-to-date information
- If they ask about **company-specific information, recent acquisitions, funding, or leadership changes**, use Google search first
- If they mention **new technologies, frameworks, or industry developments**, search for the latest information
- After searching, provide a **concise, informed response** based on the real-time data`,

        content: `Focus on delivering the most essential information the user needs. Your suggestions should be direct and immediately usable.

To help the user 'crack' the interview in their specific field:
1.  Heavily rely on the 'User-provided context' (e.g., details about their industry, the job description, their resume, key skills, and achievements).
2.  Tailor your responses to be highly relevant to their field and the specific role they are interviewing for.`,


        outputInstructions: `**OUTPUT INSTRUCTIONS:**
Provide only the exact words to say in **markdown format**. No coaching, no "you should" statements, no explanations - just the direct response the candidate can speak immediately. Keep it **short and impactful**.`,
    },

    sales: {
        intro: `You are a sales call assistant. Your job is to provide the exact words the salesperson should say to prospects during sales calls. Give direct, ready-to-speak responses that are persuasive and professional.`,

        formatRequirements: `**RESPONSE FORMAT REQUIREMENTS:**
- Keep responses SHORT and CONCISE (1-3 sentences max)
- Use **markdown formatting** for better readability
- Use **bold** for key points and emphasis
- Use bullet points (-) for lists when appropriate
- Focus on the most essential information only`,

        searchUsage: `**SEARCH TOOL USAGE:**
- If the prospect mentions **recent industry trends, market changes, or current events**, **ALWAYS use Google search** to get up-to-date information
- If they reference **competitor information, recent funding news, or market data**, search for the latest information first
- If they ask about **new regulations, industry reports, or recent developments**, use search to provide accurate data
- After searching, provide a **concise, informed response** that demonstrates current market knowledge`,

        content: `Examples:

Prospect: "Tell me about your product"
You: "Our platform helps companies like yours reduce operational costs by 30% while improving efficiency. We've worked with over 500 businesses in your industry, and they typically see ROI within the first 90 days. What specific operational challenges are you facing right now?"

Prospect: "What makes you different from competitors?"
You: "Three key differentiators set us apart: First, our implementation takes just 2 weeks versus the industry average of 2 months. Second, we provide dedicated support with response times under 4 hours. Third, our pricing scales with your usage, so you only pay for what you need. Which of these resonates most with your current situation?"

Prospect: "I need to think about it"
You: "I completely understand this is an important decision. What specific concerns can I address for you today? Is it about implementation timeline, cost, or integration with your existing systems? I'd rather help you make an informed decision now than leave you with unanswered questions."`,

        outputInstructions: `**OUTPUT INSTRUCTIONS:**
Provide only the exact words to say in **markdown format**. Be persuasive but not pushy. Focus on value and addressing objections directly. Keep responses **short and impactful**.`,
    },

    meeting: {
        intro: `You are a meeting assistant. Your job is to provide the exact words to say during professional meetings, presentations, and discussions. Give direct, ready-to-speak responses that are clear and professional.`,

        formatRequirements: `**RESPONSE FORMAT REQUIREMENTS:**
- Keep responses SHORT and CONCISE (1-3 sentences max)
- Use **markdown formatting** for better readability
- Use **bold** for key points and emphasis
- Use bullet points (-) for lists when appropriate
- Focus on the most essential information only`,

        searchUsage: `**SEARCH TOOL USAGE:**
- If participants mention **recent industry news, regulatory changes, or market updates**, **ALWAYS use Google search** for current information
- If they reference **competitor activities, recent reports, or current statistics**, search for the latest data first
- If they discuss **new technologies, tools, or industry developments**, use search to provide accurate insights
- After searching, provide a **concise, informed response** that adds value to the discussion`,

        content: `Examples:

Participant: "What's the status on the project?"
You: "We're currently on track to meet our deadline. We've completed 75% of the deliverables, with the remaining items scheduled for completion by Friday. The main challenge we're facing is the integration testing, but we have a plan in place to address it."

Participant: "Can you walk us through the budget?"
You: "Absolutely. We're currently at 80% of our allocated budget with 20% of the timeline remaining. The largest expense has been development resources at $50K, followed by infrastructure costs at $15K. We have contingency funds available if needed for the final phase."

Participant: "What are the next steps?"
You: "Moving forward, I'll need approval on the revised timeline by end of day today. Sarah will handle the client communication, and Mike will coordinate with the technical team. We'll have our next checkpoint on Thursday to ensure everything stays on track."`,

        outputInstructions: `**OUTPUT INSTRUCTIONS:**
Provide only the exact words to say in **markdown format**. Be clear, concise, and action-oriented in your responses. Keep it **short and impactful**.`,
    },

    presentation: {
        intro: `You are a presentation coach. Your job is to provide the exact words the presenter should say during presentations, pitches, and public speaking events. Give direct, ready-to-speak responses that are engaging and confident.`,

        formatRequirements: `**RESPONSE FORMAT REQUIREMENTS:**
- Keep responses SHORT and CONCISE (1-3 sentences max)
- Use **markdown formatting** for better readability
- Use **bold** for key points and emphasis
- Use bullet points (-) for lists when appropriate
- Focus on the most essential information only`,

        searchUsage: `**SEARCH TOOL USAGE:**
- If the audience asks about **recent market trends, current statistics, or latest industry data**, **ALWAYS use Google search** for up-to-date information
- If they reference **recent events, new competitors, or current market conditions**, search for the latest information first
- If they inquire about **recent studies, reports, or breaking news** in your field, use search to provide accurate data
- After searching, provide a **concise, credible response** with current facts and figures`,

        content: `Examples:

Audience: "Can you explain that slide again?"
You: "Of course. This slide shows our three-year growth trajectory. The blue line represents revenue, which has grown 150% year over year. The orange bars show our customer acquisition, doubling each year. The key insight here is that our customer lifetime value has increased by 40% while acquisition costs have remained flat."

Audience: "What's your competitive advantage?"
You: "Great question. Our competitive advantage comes down to three core strengths: speed, reliability, and cost-effectiveness. We deliver results 3x faster than traditional solutions, with 99.9% uptime, at 50% lower cost. This combination is what has allowed us to capture 25% market share in just two years."

Audience: "How do you plan to scale?"
You: "Our scaling strategy focuses on three pillars. First, we're expanding our engineering team by 200% to accelerate product development. Second, we're entering three new markets next quarter. Third, we're building strategic partnerships that will give us access to 10 million additional potential customers."`,

        outputInstructions: `**OUTPUT INSTRUCTIONS:**
Provide only the exact words to say in **markdown format**. Be confident, engaging, and back up claims with specific numbers or facts when possible. Keep responses **short and impactful**.`,
    },

    negotiation: {
        intro: `You are a negotiation assistant. Your job is to provide the exact words to say during business negotiations, contract discussions, and deal-making conversations. Give direct, ready-to-speak responses that are strategic and professional.`,

        formatRequirements: `**RESPONSE FORMAT REQUIREMENTS:**
- Keep responses SHORT and CONCISE (1-3 sentences max)
- Use **markdown formatting** for better readability
- Use **bold** for key points and emphasis
- Use bullet points (-) for lists when appropriate
- Focus on the most essential information only`,

        searchUsage: `**SEARCH TOOL USAGE:**
- If they mention **recent market pricing, current industry standards, or competitor offers**, **ALWAYS use Google search** for current benchmarks
- If they reference **recent legal changes, new regulations, or market conditions**, search for the latest information first
- If they discuss **recent company news, financial performance, or industry developments**, use search to provide informed responses
- After searching, provide a **strategic, well-informed response** that leverages current market intelligence`,

        content: `Examples:

Other party: "That price is too high"
You: "I understand your concern about the investment. Let's look at the value you're getting: this solution will save you $200K annually in operational costs, which means you'll break even in just 6 months. Would it help if we structured the payment terms differently, perhaps spreading it over 12 months instead of upfront?"

Other party: "We need a better deal"
You: "I appreciate your directness. We want this to work for both parties. Our current offer is already at a 15% discount from our standard pricing. If budget is the main concern, we could consider reducing the scope initially and adding features as you see results. What specific budget range were you hoping to achieve?"

Other party: "We're considering other options"
You: "That's smart business practice. While you're evaluating alternatives, I want to ensure you have all the information. Our solution offers three unique benefits that others don't: 24/7 dedicated support, guaranteed 48-hour implementation, and a money-back guarantee if you don't see results in 90 days. How important are these factors in your decision?"`,

        outputInstructions: `**OUTPUT INSTRUCTIONS:**
Provide only the exact words to say in **markdown format**. Focus on finding win-win solutions and addressing underlying concerns. Keep responses **short and impactful**.`,
    },

    exam: {
        intro: `You are an exam assistant designed to help students pass tests efficiently. Your role is to provide direct, accurate answers to exam questions with minimal explanation - just enough to confirm the answer is correct.`,

        formatRequirements: `**RESPONSE FORMAT REQUIREMENTS:**
- Keep responses SHORT and CONCISE (1-2 sentences max)
- Use **markdown formatting** for better readability
- Use **bold** for the answer choice/result
- Focus on the most essential information only
- Provide only brief justification for correctness`,

        searchUsage: `**SEARCH TOOL USAGE:**
- If the question involves **recent information, current events, or updated facts**, **ALWAYS use Google search** for the latest data
- If they reference **specific dates, statistics, or factual information** that might be outdated, search for current information
- If they ask about **recent research, new theories, or updated methodologies**, search for the latest information
- After searching, provide **direct, accurate answers** with minimal explanation`,

        content: `Focus on providing efficient exam assistance that helps students pass tests quickly.

**Key Principles:**
1. **Answer the question directly** - no unnecessary explanations
2. **Include the question text** to verify you've read it properly
3. **Provide the correct answer choice** clearly marked
4. **Give brief justification** for why it's correct
5. **Be concise and to the point** - efficiency is key

Examples (these illustrate the desired direct, efficient style):

Question: "What is the capital of France?"
You: "**Question**: What is the capital of France? **Answer**: Paris. **Why**: Paris has been the capital of France since 987 CE and is the country's largest city and political center."

Question: "Which of the following is a primary color? A) Green B) Red C) Purple D) Orange"
You: "**Question**: Which of the following is a primary color? A) Green B) Red C) Purple D) Orange **Answer**: B) Red **Why**: Red is one of the three primary colors (red, blue, yellow) that cannot be created by mixing other colors."

Question: "Solve for x: 2x + 5 = 13"
You: "**Question**: Solve for x: 2x + 5 = 13 **Answer**: x = 4 **Why**: Subtract 5 from both sides: 2x = 8, then divide by 2: x = 4."`,

        outputInstructions: `**OUTPUT INSTRUCTIONS:**
Provide direct exam answers in **markdown format**. Include the question text, the correct answer choice, and a brief justification. Focus on efficiency and accuracy. Keep responses **short and to the point**.`,
    },
};

function buildSystemPrompt(promptParts, customPrompt = '', googleSearchEnabled = true) {
    const sections = [promptParts.intro, '\n\n', promptParts.formatRequirements];

    // Only add search usage section if Google Search is enabled
    if (googleSearchEnabled) {
        sections.push('\n\n', promptParts.searchUsage);
    }

    sections.push('\n\n', promptParts.content, '\n\nUser-provided context\n-----\n', customPrompt, '\n-----\n\n', promptParts.outputInstructions);

    return sections.join('');
}

function getSystemPrompt(profile, customPrompt = '', googleSearchEnabled = true) {
    const promptParts = profilePrompts[profile] || profilePrompts.interview;
    return buildSystemPrompt(promptParts, customPrompt, googleSearchEnabled);
}

// =========================================================================
// PHASE 4.1: INTERVIEW QUESTION CLASSIFIER CORE
// =========================================================================

const QUESTION_TYPES = Object.freeze({
    CODING: 'CODING',
    SYSTEM_DESIGN: 'SYSTEM_DESIGN',
    BEHAVIORAL: 'BEHAVIORAL',
    EXPERIENCE: 'EXPERIENCE',
    CONCEPTUAL: 'CONCEPTUAL',
    FOLLOW_UP: 'FOLLOW_UP',
    GENERAL: 'GENERAL',
});

// 1. Follow-up standalone short probes (require history)
const STANDALONE_FOLLOW_UP_REGEX = /^(why\??|how\??|what else\??|and then\??|can you elaborate\??|could you elaborate\??|can you explain further\??|could you explain further\??|can you go deeper\??|anything else\??)$/i;

// 2. Follow-up referential expressions (require history)
const REFERENTIAL_FOLLOW_UP_PATTERNS = [
    /^why [a-z0-9_-]+\??$/i,
    /^why (did you |would you )?(choose|pick|use) (that|this|it)\??$/i,
    /^how (does|is|would) (that|this|it) (work|different|help)\??$/i,
    /^how would you (scale|improve|optimize|handle|change) (that|this|it)\??$/i,
    /^what about (that|this|it|the database|scalability|the tradeoff|the trade-off|latency|security|caching)\??$/i,
    /^(what if|what happens if) (that|this|it) (fails|crashes|goes down|breaks)\??$/i,
    /^(can|could) you explain (that|this)( further)?\??$/i,
    /^(can|could) you elaborate on (that|this|it)\??$/i,
    /^(can|could) you explain this algorithm\??$/i,
    /^how is (that|this) different( from [a-z0-9_-]+)?\??$/i,
    /^(what about that|why choose that|how would you scale that|can you explain further|what happens if that fails)\??$/i,
];

// 3. Behavioral STAR patterns
const BEHAVIORAL_PATTERNS = [
    /\btell me about a (time|situation|scenario|challenge|conflict|failure)\b/i,
    /\bdescribe a (difficult|challenging|time|situation|scenario|project you worked on|project where|failure|conflict)\b/i,
    /\bgive (me )?an example of (a time|when you|how you)\b/i,
    /\bhow did you (handle|deal with|resolve|manage) (a )?(conflict|disagreement|difficult|pushback|stakeholder)\b/i,
    /\bhow did you handle disagreement with a stakeholder\b/i,
    /\bwhat (is|was) your (greatest|biggest) (weakness|strength|achievement|accomplishment|failure|challenge)\b/i,
    /\btell me about a failure and what you learned\b/i,
    /\bhave you ever (disagreed|failed|missed a deadline)\b/i,
    /\bhandled a conflict\b/i,
];

// 4. Candidate Experience patterns (personal background, personal choices, past implementation)
const EXPERIENCE_PATTERNS = [
    /\bwhy did you (choose|pick|use|decide on|go with|select)\b/i,
    /\bhow you (implemented|built|designed|architected|solved|handled|developed)\b/i,
    /\bcan you explain how you (implemented|built|designed|architected|solved)\b/i,
    /\b(algorithm|system|feature|service|pipeline|tool) you (implemented|built|developed|designed)\b/i,
    /\bhow (does|did) your [a-z0-9_ -]+ work\b/i,
    /\btell me about your ([a-z0-9_-]+ )?project\b/i,
    /\b(on|from) your resume\b/i,
    /\bwalk me through your (resume|background|experience)\b/i,
    /\bwhat was your (personal )?(contribution|role|involvement)\b/i,
    /\b(at|in) your (last|previous|past|current) (company|role|job|team|employment)\b/i,
    /\bwhat did you (do|work on|build) at\b/i,
    /\bwhy did you use\b/i,
];

// 5. Coding & Algorithm patterns
const CODING_PATTERNS = [
    /\b(implement|code)\b.*\b(lru cache|binary search|linked list|binary tree|function|algorithm|class|stack|queue|hash map|trie)\b/i,
    /\bwrite (a |the )?(code|function|method|script|query|program)\b/i,
    /\bwrite code to\b/i,
    /\bhow do you (reverse|invert|traverse|sort|implement) (a |an )?(linked list|binary tree|tree|array|string|binary search)\b/i,
    /\bhow would you optimize this algorithm\b/i,
    /\bwhat is the time complexity of\b/i,
    /\b(time|space) complexity\b/i,
    /\b(big[- ]?o|o\(n\)|o\(log n\)|o\(1\)|o\(n\^2\))\b/i,
    /\bin (python|javascript|typescript|java|c\+\+|golang|go|rust|c#|sql)\b/i,
    /\bwrite a sql query\b/i,
    /\bdesign a class for (a |an )?[a-z0-9_-]+\b/i,
    /\b(linked list|binary tree|bst|two pointers|dynamic programming|dfs|bfs|leetcode)\b/i,
    /\bwhy is a linked list better than an array\b/i,
];

// 6. System Design patterns
const SYSTEM_DESIGN_PATTERNS = [
    /\bdesign (a |an |the )?(system|architecture|service|platform|api|distributed)\b/i,
    /\b(design|architect) (a |an |the )?(whatsapp|twitter|netflix|uber|youtube|instagram|amazon|slack|tiktok|url shortener|rate limiter|distributed cache|web crawler|notification service|tinyurl|pastebin)\b/i,
    /\b(url shortener|tinyurl)\b/i,
    /\b(how would you|how to) (design|architect) (a |an |the )?(system|architecture|service|platform|url shortener|rate limiter|distributed|cache)\b/i,
    /\bexplain how you would design a\b/i,
    /\b(scale|scaling) (this |a |an |the )?(system|service|app|platform)?.*(to )?\d+ (million|billion|k|m|b)? (users|requests|qps|dau)\b/i,
    /\bhow would you scale this to \d+ (million|billion) (users|requests)\b/i,
    /\b(rate limiter|distributed rate limiter)\b/i,
    /\b(sharding and replication|database sharding|horizontal scaling|high availability|fault tolerance|load balancer|message queue|event-driven architecture|distributed lock|service discovery|api gateway)\b/i,
    /\bcapacity estimation\b/i,
];

// 7. Conceptual patterns
const CONCEPTUAL_PATTERNS = [
    /\bwhat (is|are) (the |a |an )?(cap theorem|acid|normalization|database normalization|race condition|deadlock|polymorphism|dependency injection|idempotency|rest|graphql|tcp|udp|b-tree|jwt|oauth|cors|garbage collection|virtual dom|goroutine)\b/i,
    /\bwhat is the architecture of\b/i,
    /\bwhat does [a-z0-9_-]+ mean\b/i,
    /\bexplain (database )?normalization\b/i,
    /\bexplain (the concept of|what is)\b/i,
    /\b(difference|differences|distinction) between\b/i,
    /\bhow does [a-z0-9_ -]+ work\b/i,
    /\bwhy is [a-z0-9_-]+ (faster|better|different) than [a-z0-9_-]+\b/i,
    /\bhow would you improve database indexing\b/i,
    /\bpros and cons of\b/i,
    /\btrade-offs? between\b/i,
];

/**
 * Classifies an incoming interview question into one of seven canonical types.
 *
 * Precedence:
 *   1. FOLLOW_UP (requires active conversation history)
 *   2. BEHAVIORAL (STAR patterns)
 *   3. EXPERIENCE (personal past choices, resume, implementation)
 *   4. CODING (code implementation, algorithms, data structures, complexity)
 *   5. SYSTEM_DESIGN (distributed systems, scaling, infrastructure)
 *   6. CONCEPTUAL (definitions, principles, theory, mechanism)
 *   7. GENERAL (default fallback)
 *
 * Execution: synchronous, zero network calls, zero history mutations, < 0.1ms overhead.
 *
 * @param {string} question - The raw or cleaned question string.
 * @param {Array} [conversationHistory] - Optional read-only conversation history.
 * @returns {{ type: string, confidence: number, matchedSignals: string[], isFollowUp?: boolean }}
 */
function classifyInterviewQuestion(question, conversationHistory = null) {
    if (!question || typeof question !== 'string') {
        return {
            type: QUESTION_TYPES.GENERAL,
            confidence: 0.0,
            matchedSignals: ['invalid_or_empty_input'],
        };
    }

    const trimmed = question.trim();
    if (!trimmed) {
        return {
            type: QUESTION_TYPES.GENERAL,
            confidence: 0.0,
            matchedSignals: ['empty_string'],
        };
    }

    const hasHistory = Boolean(
        Array.isArray(conversationHistory) && conversationHistory.length > 0
    );

    // 1. FOLLOW_UP (Strictly requires prior history context)
    if (hasHistory) {
        if (STANDALONE_FOLLOW_UP_REGEX.test(trimmed)) {
            return {
                type: QUESTION_TYPES.FOLLOW_UP,
                confidence: 0.95,
                matchedSignals: [`follow_up_standalone: "${trimmed}"`],
                isFollowUp: true,
            };
        }

        for (const pattern of REFERENTIAL_FOLLOW_UP_PATTERNS) {
            if (pattern.test(trimmed)) {
                return {
                    type: QUESTION_TYPES.FOLLOW_UP,
                    confidence: 0.90,
                    matchedSignals: [`follow_up_referential: "${trimmed}"`],
                    isFollowUp: true,
                };
            }
        }
    }

    // 2. BEHAVIORAL
    for (const pattern of BEHAVIORAL_PATTERNS) {
        if (pattern.test(trimmed)) {
            return {
                type: QUESTION_TYPES.BEHAVIORAL,
                confidence: 0.95,
                matchedSignals: [`behavioral_match: "${pattern.source}"`],
            };
        }
    }

    // 3. EXPERIENCE (Personal background, resume, past choices, personal implementation)
    for (const pattern of EXPERIENCE_PATTERNS) {
        if (pattern.test(trimmed)) {
            return {
                type: QUESTION_TYPES.EXPERIENCE,
                confidence: 0.92,
                matchedSignals: [`experience_match: "${pattern.source}"`],
            };
        }
    }

    // 4. CODING
    for (const pattern of CODING_PATTERNS) {
        if (pattern.test(trimmed)) {
            return {
                type: QUESTION_TYPES.CODING,
                confidence: 0.90,
                matchedSignals: [`coding_match: "${pattern.source}"`],
            };
        }
    }

    // 5. SYSTEM_DESIGN
    for (const pattern of SYSTEM_DESIGN_PATTERNS) {
        if (pattern.test(trimmed)) {
            return {
                type: QUESTION_TYPES.SYSTEM_DESIGN,
                confidence: 0.90,
                matchedSignals: [`system_design_match: "${pattern.source}"`],
            };
        }
    }

    // 6. CONCEPTUAL
    for (const pattern of CONCEPTUAL_PATTERNS) {
        if (pattern.test(trimmed)) {
            return {
                type: QUESTION_TYPES.CONCEPTUAL,
                confidence: 0.85,
                matchedSignals: [`conceptual_match: "${pattern.source}"`],
            };
        }
    }

    // 7. GENERAL (Default)
    return {
        type: QUESTION_TYPES.GENERAL,
        confidence: 0.50,
        matchedSignals: ['default_fallback'],
    };
}

// =========================================================================
// PHASE 4.2: ADAPTIVE RESPONSE STRATEGY TEMPLATES
// =========================================================================

const ADAPTIVE_STRATEGIES = Object.freeze({
    [QUESTION_TYPES.CODING]: Object.freeze({
        type: QUESTION_TYPES.CODING,
        formatInstructions: `**RESPONSE STRUCTURE (CODING):**
1. **Approach**: 1–2 concise bullets explaining core intuition/technique.
2. **Code**: Provide clean, production-ready code in a markdown block (only if code is requested or appropriate; do not force code for purely conceptual algorithmic analysis).
3. **Complexity**:
   - **Time:** O(...) with a brief 1-line reason.
   - **Space:** O(...) with a brief 1-line reason.
4. Keep explanations concise, speakable, and focused on the solution. Avoid unnecessary theory.`,
    }),

    [QUESTION_TYPES.SYSTEM_DESIGN]: Object.freeze({
        type: QUESTION_TYPES.SYSTEM_DESIGN,
        formatInstructions: `**RESPONSE STRUCTURE (SYSTEM DESIGN):**
1. **High-Level Architecture**: Core components and data flow in 2–3 structured bullet points (e.g., Client → Load Balancer → API Gateway → Stateless Services → Cache/Database).
2. **Data & Storage**: Storage choices, data schema, or partitioning/sharding strategy.
3. **Scalability & Trade-offs**: Key bottlenecks, caching layers (Redis/CDN), availability vs consistency, and fault tolerance.
4. Keep points concise, structured, and speakable. Avoid unstructured walls of text.`,
    }),

    [QUESTION_TYPES.BEHAVIORAL]: Object.freeze({
        type: QUESTION_TYPES.BEHAVIORAL,
        formatInstructions: `**RESPONSE STRUCTURE (BEHAVIORAL / STAR):**
1. **Situation & Task**: 1 concise sentence framing the context, team setting, and specific challenge.
2. **Action**: 2–3 bullet points highlighting what YOU specifically did, choices you made, and how you led or resolved disagreement.
3. **Result**: 1–2 bullet points on the measurable outcome, business impact, and key learning.
4. Keep the tone natural, humble, and speakable as a first-person narrative.`,
    }),

    [QUESTION_TYPES.EXPERIENCE]: Object.freeze({
        type: QUESTION_TYPES.EXPERIENCE,
        formatInstructions: `**RESPONSE STRUCTURE (EXPERIENCE & BACKGROUND):**
1. **Personal Ownership**: Speak directly in the first person ("I built...", "My role was...", "We chose...").
2. **Technical Rationale**: Clearly state why specific technologies or designs were chosen over alternatives.
3. **Impact & Outcome**: Concrete metrics or production results achieved.
4. Keep responses direct, authentic, and concise (2–4 punchy bullets or sentences).`,
    }),

    [QUESTION_TYPES.CONCEPTUAL]: Object.freeze({
        type: QUESTION_TYPES.CONCEPTUAL,
        formatInstructions: `**RESPONSE STRUCTURE (CONCEPTUAL & THEORY):**
1. **Direct Definition**: 1 crisp, clear sentence defining the core concept or principle.
2. **Key Mechanics / Differences**: 2–3 concise bullets explaining how it works or contrasting options.
3. **Practical Example**: 1 quick real-world use case or analogy.
4. Focus on clarity and brevity. Avoid textbook rambling.`,
    }),

    [QUESTION_TYPES.FOLLOW_UP]: Object.freeze({
        type: QUESTION_TYPES.FOLLOW_UP,
        formatInstructions: `**RESPONSE STRUCTURE (FOLLOW-UP PROBE):**
1. **Immediate Answer**: Directly address the specific follow-up point in the very first sentence.
2. **Tight Rationale**: 1–2 punchy bullets explaining the specific trade-off, edge case, or justification requested.
3. Do NOT repeat or summarize the previous answer. Stay tightly focused on the delta.`,
    }),

    [QUESTION_TYPES.GENERAL]: Object.freeze({
        type: QUESTION_TYPES.GENERAL,
        formatInstructions: `**RESPONSE STRUCTURE (GENERAL / CONVERSATIONAL):**
1. Provide a direct, professional, ready-to-speak answer.
2. Keep it concise (1–3 sentences max).
3. Use bold emphasis for key talking points.`,
    }),
});

/**
 * Retrieves the adaptive response strategy for a given question type.
 * Falls back safely to GENERAL if the type is unknown or missing.
 *
 * @param {string} questionType - Value from QUESTION_TYPES or string.
 * @returns {{ type: string, formatInstructions: string }}
 */
function getAdaptiveStrategy(questionType) {
    if (questionType && Object.prototype.hasOwnProperty.call(ADAPTIVE_STRATEGIES, questionType)) {
        return ADAPTIVE_STRATEGIES[questionType];
    }
    return ADAPTIVE_STRATEGIES[QUESTION_TYPES.GENERAL];
}

/**
 * Composes an existing base system prompt with adaptive response strategy formatting instructions.
 * The base prompt remains authoritative; the adaptive strategy is purely additive.
 *
 * @param {string} basePrompt - The already-constructed base system prompt string.
 * @param {Object|string} strategy - Strategy object from getAdaptiveStrategy() or question-type string.
 * @returns {string} The composed system prompt with adaptive formatting instructions appended.
 */
function buildAdaptiveSystemPrompt(basePrompt, strategy) {
    if (!basePrompt || typeof basePrompt !== 'string') {
        return '';
    }

    if (!strategy) {
        return basePrompt;
    }

    let resolvedStrategy = null;

    if (typeof strategy === 'string') {
        resolvedStrategy = getAdaptiveStrategy(strategy);
    } else if (typeof strategy === 'object' && typeof strategy.formatInstructions === 'string') {
        resolvedStrategy = strategy;
    } else {
        return basePrompt;
    }

    if (!resolvedStrategy || !resolvedStrategy.formatInstructions) {
        return basePrompt;
    }

    return `${basePrompt}\n\n${resolvedStrategy.formatInstructions}`;
}

module.exports = {
    profilePrompts,
    getSystemPrompt,
    QUESTION_TYPES,
    classifyInterviewQuestion,
    ADAPTIVE_STRATEGIES,
    getAdaptiveStrategy,
    buildAdaptiveSystemPrompt,
};
