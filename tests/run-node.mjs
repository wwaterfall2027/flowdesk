// CI entry point: node tests/run-node.mjs

try {
  const { run } = await import('./signals.test.js');
  const results = await run();

  if (!Array.isArray(results) || results.length === 0) {
    throw new Error('The test runner returned no test results.');
  }

  let passed = 0;

  for (const result of results) {
    if (typeof result?.ok !== 'boolean' || typeof result.name !== 'string') {
      throw new Error('The test runner returned an invalid result.');
    }

    if (result.ok) {
      passed++;
      console.log(`ok   ${result.name}`);
    } else {
      console.log(`FAIL ${result.name} :: ${result.err ?? 'No error details provided.'}`);
    }
  }

  console.log(`${passed}/${results.length} passing`);
  process.exitCode = passed === results.length ? 0 : 1;
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`FAIL Test runner :: ${message}`);
  process.exitCode = 1;
}
