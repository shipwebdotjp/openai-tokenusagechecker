#!/usr/bin/env node
import('../src/index.js')
  .then(mod => {
    if (mod && typeof mod.main === 'function') {
      // Return main() so the outer catch also covers runtime rejections.
      return mod.main();
    } else {
      console.error('Error: CLI entry module does not export main()');
      process.exit(1);
    }
  })
  .catch(err => {
    console.error('Error starting CLI:', err?.message ?? err);
    process.exit(1);
  });
