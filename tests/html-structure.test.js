'use strict';

// Browsers and jsdom silently repair a stray closing tag, so a page can pass
// every DOM test and still render a section outside its container (20/12/2026:
// an extra </div> in the popup pushed the team card out of the form wrapper).
// This walks the raw markup with a stack and fails on any mismatch.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr', 'path', 'circle', 'rect', 'line', 'polyline', 'polygon', 'use', 'stop']);

function mismatches(html) {
  const clean = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<script\b[\s\S]*?<\/script>/gi, '<script></script>')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '<style></style>');
  const stack = [];
  const problems = [];
  const re = /<(\/?)([a-zA-Z][\w-]*)\b[^>]*?(\/?)>/g;
  let m;
  while ((m = re.exec(clean))) {
    const [, closing, rawName, selfClosing] = m;
    const name = rawName.toLowerCase();
    if (name === '!doctype') continue;
    if (!closing) {
      if (!VOID.has(name) && !selfClosing) stack.push({ name, at: m.index });
      continue;
    }
    if (VOID.has(name)) continue;
    const top = stack.pop();
    if (!top || top.name !== name) {
      const line = clean.slice(0, m.index).split('\n').length;
      problems.push(`line ${line}: </${name}> closes ${top ? `<${top.name}>` : 'nothing'}`);
      if (top) stack.push(top);
    }
  }
  for (const open of stack) problems.push(`<${open.name}> never closed (line ${clean.slice(0, open.at).split('\n').length})`);
  return problems;
}

const DIR = path.join(__dirname, '..', 'app', 'html');
for (const file of fs.readdirSync(DIR).filter((f) => f.endsWith('.html'))) {
  test(`${file}: every tag closes in order`, () => {
    assert.deepEqual(mismatches(fs.readFileSync(path.join(DIR, file), 'utf8')), []);
  });
}

test('the checker catches a stray closing tag', () => {
  assert.equal(mismatches('<div><p>a</p></div></div>').length, 1);
  assert.deepEqual(mismatches('<div><input type="checkbox"><svg><path d="M0"/></svg></div>'), []);
});
