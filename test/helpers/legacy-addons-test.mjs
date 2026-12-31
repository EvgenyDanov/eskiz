// Explicit legacy-provider regression preload. Only Node's test runner or isolated fixture
// process can set this flag. Normal managed/server startup never loads this test file.
const testRunner=!!process.env.NODE_TEST_CONTEXT||process.argv.some(x=>/[/\\](?:test[/\\].+|bin[/\\]gate(?:-e2e)?\.mjs)$/.test(x))
const isolatedDemo=process.env.PSC_DEMO==='1'&&typeof process.send==='function'&&!!process.env.PSC_TEST_LISTENER_TOKEN
if(testRunner||isolatedDemo)globalThis[Symbol.for('eskiz.isolated-legacy-addon-test')]=true
