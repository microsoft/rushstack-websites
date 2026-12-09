// Copyright (c) Microsoft Corporation. All rights reserved. Licensed under the MIT license.
// See LICENSE in the project root for license information.

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { updateApiDocs } = require('../update-api-docs');

function createFixture(t, options = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'api docs test '));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const siteFolder = path.join(root, 'site');
  const inputFolder = path.join(root, 'api input');
  const pagesFolder = path.join(siteFolder, 'docs/pages');
  const navigationPath = path.join(siteFolder, 'data/api_nav.json');
  const packageFolder = path.join(siteFolder, 'node_modules/@microsoft/api-documenter');
  fs.mkdirSync(pagesFolder, { recursive: true });
  fs.mkdirSync(path.dirname(navigationPath), { recursive: true });
  fs.mkdirSync(packageFolder, { recursive: true });
  fs.mkdirSync(inputFolder);
  fs.writeFileSync(path.join(pagesFolder, 'old.md'), 'previous documentation');
  fs.writeFileSync(
    navigationPath,
    JSON.stringify({
      type: 'category',
      items: [
        { type: 'doc', label: '(members)', id: 'pages/index' },
        { type: 'doc', label: '@example/api', id: 'pages/example' }
      ]
    })
  );
  fs.writeFileSync(
    path.join(inputFolder, 'example.api.json'),
    JSON.stringify({ kind: 'Package', name: '@example/api' })
  );
  fs.writeFileSync(
    path.join(packageFolder, 'package.json'),
    JSON.stringify({ bin: { 'api-documenter': './documenter.js' } })
  );
  fs.writeFileSync(
    path.join(packageFolder, 'documenter.js'),
    `
const fs = require('node:fs');
const path = require('node:path');
const outputFolder = process.argv[process.argv.indexOf('--output-folder') + 1];
fs.mkdirSync(outputFolder, { recursive: true });
fs.writeFileSync(path.join(outputFolder, 'index.md'), 'new documentation');
if (${Boolean(options.fail)}) {
  process.exit(1);
}
fs.writeFileSync(path.join(outputFolder, 'example.md'), 'new package');
if (!${Boolean(options.missingNavigation)}) {
  fs.writeFileSync(
    path.join(outputFolder, '..', 'api_nav.json'),
    JSON.stringify({
      type: 'category',
      items: [
        { type: 'doc', label: '(members)', id: 'pages/index' },
        { type: 'doc', label: '@example/api', id: 'pages/example' },
        ...(${Boolean(
          options.duplicateLinks
        )} ? [{ type: 'doc', label: 'Merged declaration', id: 'pages/example' }] : [])
      ]
    })
  );
}
`
  );
  return { siteFolder, inputFolder, pagesFolder, navigationPath };
}

function assertUnchanged({ siteFolder, pagesFolder, navigationPath }, previousNavigation) {
  assert.deepEqual(fs.readdirSync(pagesFolder), ['old.md']);
  assert.equal(fs.readFileSync(path.join(pagesFolder, 'old.md'), 'utf8'), 'previous documentation');
  assert.equal(fs.readFileSync(navigationPath, 'utf8'), previousNavigation);
  assert.deepEqual(fs.readdirSync(path.join(siteFolder, 'temp')), []);
}

test('replaces a complete snapshot, removes stale pages, and can run again with paths containing spaces', (t) => {
  const { siteFolder, inputFolder, pagesFolder, navigationPath } = createFixture(t);
  updateApiDocs(inputFolder, siteFolder);
  assert.deepEqual(fs.readdirSync(pagesFolder).sort(), ['example.md', 'index.md']);
  assert.equal(fs.readFileSync(path.join(pagesFolder, 'index.md'), 'utf8'), 'new documentation');
  const navigation = fs.readFileSync(navigationPath, 'utf8');
  updateApiDocs(inputFolder, siteFolder);
  assert.equal(fs.readFileSync(navigationPath, 'utf8'), navigation);
  assert.deepEqual(fs.readdirSync(path.join(siteFolder, 'temp')), []);
});

test('keeps existing output when generation fails after writing partial pages', (t) => {
  const fixture = createFixture(t, { fail: true });
  const previousNavigation = fs.readFileSync(fixture.navigationPath, 'utf8');
  assert.throws(() => updateApiDocs(fixture.inputFolder, fixture.siteFolder), /exit code 1/);
  assertUnchanged(fixture, previousNavigation);
});

test('allows merged declarations to link to the same generated page', (t) => {
  const { siteFolder, inputFolder, navigationPath } = createFixture(t, { duplicateLinks: true });
  updateApiDocs(inputFolder, siteFolder);
  const { items } = JSON.parse(fs.readFileSync(navigationPath, 'utf8'));
  assert.equal(items.filter(({ id }) => id === 'pages/example').length, 2);
});

test('keeps existing output when successful generation omits navigation', (t) => {
  const fixture = createFixture(t, { missingNavigation: true });
  const previousNavigation = fs.readFileSync(fixture.navigationPath, 'utf8');
  assert.throws(() => updateApiDocs(fixture.inputFolder, fixture.siteFolder), /api_nav.json/);
  assertUnchanged(fixture, previousNavigation);
});

test('rejects empty or incomplete package input, including a package represented by a leaf document', (t) => {
  const { inputFolder, siteFolder, pagesFolder } = createFixture(t);
  fs.writeFileSync(
    path.join(inputFolder, 'example.api.json'),
    JSON.stringify({ kind: 'Package', name: '@example/different' })
  );
  assert.throws(() => updateApiDocs(inputFolder, siteFolder), /missing documented packages: @example\/api/);
  fs.unlinkSync(path.join(inputFolder, 'example.api.json'));
  assert.throws(() => updateApiDocs(inputFolder, siteFolder), /No .api.json packages/);
  assert.deepEqual(fs.readdirSync(pagesFolder), ['old.md']);
});

test('restores previous output if promotion fails', (t) => {
  const fixture = createFixture(t);
  const previousNavigation = fs.readFileSync(fixture.navigationPath, 'utf8');
  const renameSync = fs.renameSync;
  t.mock.method(fs, 'renameSync', (source, target) => {
    if (source.endsWith('api_nav.json')) {
      throw new Error('Simulated navigation promotion failure');
    }

    return renameSync(source, target);
  });
  assert.throws(() => updateApiDocs(fixture.inputFolder, fixture.siteFolder), /promotion failure/);
  assertUnchanged(fixture, previousNavigation);
});

test('renders legacy generated separators without changing the checked-in Markdown', () => {
  const { preprocessor } = require('../../docusaurus.config').markdown;
  const fileContent =
    '---\r\nhide_title: true\r\n---\r\n' +
    '<!-- Do not edit this file. It is automatically generated by API Documenter. -->\r\n' +
    'A type { value: string }<></> and require("<></>@<></>example/api").';
  const result = preprocessor({
    filePath: path.resolve(__dirname, '../../docs/pages/example.md'),
    fileContent
  });
  assert.equal(result, fileContent.replaceAll('<></>', '<!-- -->'));
});

test('leaves modern generated pages and hand-authored MDX untouched', () => {
  const { preprocessor } = require('../../docusaurus.config').markdown;
  const fileContent =
    '---\nhide_title: true\nmdx:\n  format: md\n---\n' +
    '<!-- Do not edit this file. It is automatically generated by API Documenter. -->\n' +
    'An empty React fragment: `<></>`.';
  assert.equal(
    preprocessor({ filePath: path.resolve(__dirname, '../../docs/pages/example.md'), fileContent }),
    fileContent
  );
  const handAuthored = 'An empty React fragment: `<></>`.';
  assert.equal(
    preprocessor({
      filePath: path.resolve(__dirname, '../../docs/guide.mdx'),
      fileContent: handAuthored
    }),
    handAuthored
  );
});
