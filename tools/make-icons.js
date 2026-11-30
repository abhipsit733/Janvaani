'use strict';

// Writes the home-screen icon files into public/ from src/icons.js, which draws
// the artwork in code. Run `npm run icons` after changing the drawing.

const fs = require('fs');
const path = require('path');
const icons = require('../src/icons');

const outDir = path.join(__dirname, '..', 'public');

for (const route of Object.keys(icons.ROUTES)) {
  const file = path.join(outDir, path.basename(route));
  fs.writeFileSync(file, icons.forRoute(route));
  console.log('wrote', path.relative(path.join(__dirname, '..'), file));
}

