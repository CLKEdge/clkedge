// Runs every *.test.js in this folder against the real CLKEdge.html source
// and prints a summary. Exits 0 if everything passes, 1 if anything fails —
// safe to wire into a pre-build or CI step later.
const fs = require('fs');
const path = require('path');
const { SOURCE_PATH } = require('./harness');

const testFiles = fs.readdirSync(__dirname)
  .filter(f => f.endsWith('.test.js'))
  .sort();

(async () => {
  console.log(`CLKEdge test suite — source: ${SOURCE_PATH}\n`);
  let totalPass = 0, totalFail = 0;
  const failedSuites = [];

  for (const file of testFiles) {
    let suite;
    try {
      suite = await require(path.join(__dirname, file))();
    } catch (e) {
      console.log(`\n${file}`);
      console.log(`  FAIL  (threw before any checks ran)\n        -> ${e.message}`);
      totalFail += 1;
      failedSuites.push(file);
      continue;
    }
    console.log(`\n${suite.name} (${file})`);
    suite.print();
    totalPass += suite.passed;
    totalFail += suite.failed;
    if (suite.failed > 0) failedSuites.push(file);
  }

  console.log(`\n${'─'.repeat(60)}`);
  console.log(`${totalPass} passed, ${totalFail} failed`);
  if (failedSuites.length) {
    console.log(`Failed in: ${failedSuites.join(', ')}`);
    process.exit(1);
  }
  process.exit(0);
})();
