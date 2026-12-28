// Deterministic Electron test: run via `npm run test:electron`.
// Isolate all user data/keys in a throwaway temp home so real config is never touched.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'meetpilot-electron-test-'));
process.env.USERPROFILE = tmpHome;
process.env.HOME = tmpHome;
process.env.APPDATA = tmpHome;

const { app, BrowserWindow } = require('electron');
app.setPath('userData', path.join(tmpHome, 'userData'));

app.whenReady().then(async () => {
    console.log('[TEST_RENDERER] Starting renderer optimization test suite...');

    const win = new BrowserWindow({
        show: false,
        webPreferences: {
            nodeIntegration: true,
            contextIsolation: false,
            // Hidden windows throttle timers/rAF by default; the streaming simulation needs real timing.
            backgroundThrottling: false
        }
    });

    // Load local vendored assets via absolute file:// URLs so the test runs offline.
    const markedUrl = pathToFileURL(path.join(__dirname, 'src/assets/marked-4.3.0.min.js')).href;
    const purifyUrl = pathToFileURL(path.join(__dirname, 'src/assets/purify.min.js')).href;

    // Load an HTML page that imports marked, DOMPurify, Lit, and AssistantView
    const htmlContent = `
    <!DOCTYPE html>
    <html>
    <head>
        <script src="${markedUrl}"></script>
        <script src="${purifyUrl}"></script>
    </head>
    <body>
        <div id="container"></div>
        <script type="module">
            import { AssistantView } from './src/components/views/AssistantView.js';

            window.runTestSuite = async function() {
                const results = {
                    passed: 0,
                    failed: 0,
                    tests: []
                };

                function assert(name, condition, details = '') {
                    if (condition) {
                        results.passed++;
                        results.tests.push({ name, status: 'PASS', details });
                        console.log('  [PASS]', name);
                    } else {
                        results.failed++;
                        results.tests.push({ name, status: 'FAIL', details });
                        console.error('  [FAIL]', name, details);
                    }
                }

                const view = new AssistantView();
                document.getElementById('container').appendChild(view);
                await view.updateComplete;

                // Test 1: Markdown Rendering
                console.log('\\n1. Testing Markdown rendering...');
                const mdSample = '# Header 1\\n**Bold text** and *italic text*\\n- Item 1\\n- Item 2\\n\\n\`\`\`js\\nconsole.log("hello");\\n\`\`\`';
                const renderedMd = view.renderMarkdown(mdSample);
                // marked 4.3.0 adds a heading id attribute: <h1 id="header-1">Header 1</h1>
                assert('Markdown headers rendered', /<h1[^>]*>Header 1<\\/h1>/.test(renderedMd));
                assert('Markdown bold rendered', renderedMd.includes('<strong>Bold text</strong>'));
                assert('Markdown list rendered', renderedMd.includes('<li>Item 1</li>') && renderedMd.includes('<li>Item 2</li>'));
                assert('Markdown code rendered', renderedMd.includes('<code>') || renderedMd.includes('<pre>'));
                assert('No data-word spans created', !renderedMd.includes('data-word'));

                // Test 2: DOMPurify Sanitization
                console.log('\\n2. Testing DOMPurify sanitization...');
                const maliciousSample = 'Dangerous <script>alert("xss")<\\/script><img src="x" onerror="alert(1)">safe text';
                const sanitized = view.renderMarkdown(maliciousSample);
                assert('Script tags removed', !sanitized.includes('<script>') && !sanitized.includes('alert("xss")'));
                assert('Onerror handlers stripped', !sanitized.includes('onerror='));
                assert('Safe text preserved', sanitized.includes('safe text'));

                // Test 3: Short response immediate render
                console.log('\\n3. Testing short response immediate render...');
                view.responses = ['Hello world!'];
                view.currentResponseIndex = 0;
                await view.updateComplete;
                // Wait for any microtask / immediate render
                const container = view.shadowRoot.querySelector('#responseContainer');
                assert('Short response rendered', container.innerHTML.includes('Hello world!'));

                // Test 4: Streaming chunk simulation and RAF coalescing
                console.log('\\n4. Testing streaming chunks (72 chunks rapid-fire)...');
                let renderCallCount = 0;
                const originalRenderNow = view._renderResponseContentNow.bind(view);
                view._renderResponseContentNow = function() {
                    renderCallCount++;
                    return originalRenderNow();
                };

                const chunks = [];
                let fullString = '';
                for (let i = 1; i <= 72; i++) {
                    fullString += ' token' + i;
                    chunks.push(fullString);
                }

                // Simulate incoming stream: chunk 1 is new response, chunks 2..72 are updates
                view.responses = [chunks[0]];
                view.currentResponseIndex = 0;
                await view.updateComplete;

                // Send chunks 2..72 rapidly with ~3ms spacing (matching Groq ~270 chunks/s)
                const streamStartTime = performance.now();
                for (let i = 1; i < chunks.length; i++) {
                    view.responses = [chunks[i]];
                    view.requestUpdate();
                    // small delay simulating Groq burst (every ~3ms)
                    await new Promise(r => setTimeout(r, 3));
                }

                // Wait for the coalesced final frame to render. A plain timeout is flaky in a
                // hidden window because requestAnimationFrame cadence is not guaranteed.
                await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
                await new Promise(r => setTimeout(r, 20));
                const streamDuration = performance.now() - streamStartTime;

                console.log('  Stream simulation finished in ' + streamDuration.toFixed(1) + 'ms');
                console.log('  Total chunks sent: ' + chunks.length);
                console.log('  Total DOM renders executed: ' + renderCallCount);

                assert('Chunks coalesced significantly (< 72 renders)', renderCallCount < 72, 
                    'Actual renders: ' + renderCallCount + ' vs 72 chunks');
                assert('Coalescing ratio at least 2x reduction', renderCallCount <= 36,
                    'Coalescing reduced renders from 72 to ' + renderCallCount);
                assert('Final text contains complete response', container.innerHTML.includes('token72'));

                // Test 5: Rapid consecutive responses
                console.log('\\n5. Testing rapid consecutive responses...');
                view.responses = [...view.responses, 'Task B Response starting'];
                view.currentResponseIndex = 1;
                await view.updateComplete;
                assert('Task B response rendered cleanly', container.innerHTML.includes('Task B Response starting'));
                assert('Task B does not show Task A', !container.innerHTML.includes('token72'));

                // Test 6: Navigation back and forth
                console.log('\\n6. Testing response navigation...');
                view.navigateToPreviousResponse();
                await view.updateComplete;
                assert('Navigated back to Response 1', container.innerHTML.includes('token72'));
                view.navigateToNextResponse();
                await view.updateComplete;
                assert('Navigated forward to Response 2', container.innerHTML.includes('Task B Response starting'));

                return results;
            };
        </script>
    </body>
    </html>
    `;

    const tmpHtmlPath = path.join(__dirname, `test_renderer_tmp_${process.pid}.html`);
    fs.writeFileSync(tmpHtmlPath, htmlContent);

    let exitCode = 0;
    try {
        await win.loadFile(tmpHtmlPath);
        // Wait for page scripts to load
        await new Promise(r => setTimeout(r, 1000));

        const testResults = await win.webContents.executeJavaScript('window.runTestSuite()');
        console.log('\n[TEST_RENDERER RESULTS]');
        console.log('Passed:', testResults.passed);
        console.log('Failed:', testResults.failed);

        const resultsDir = path.join(__dirname, 'test-results');
        fs.mkdirSync(resultsDir, { recursive: true });
        fs.writeFileSync(
            path.join(resultsDir, 'renderer_test_results.json'),
            JSON.stringify(testResults, null, 2)
        );

        if (testResults.failed > 0) {
            console.error('Some renderer tests failed!');
            exitCode = 1;
        } else {
            console.log('All renderer tests passed successfully!');
        }
    } catch (err) {
        console.error('Error running renderer tests:', err);
        exitCode = 1;
    } finally {
        if (fs.existsSync(tmpHtmlPath)) {
            fs.unlinkSync(tmpHtmlPath);
        }
    }
    app.exit(exitCode);
});

