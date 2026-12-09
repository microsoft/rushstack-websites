// Copyright (c) Microsoft Corporation. All rights reserved. Licensed under the MIT license.
// See LICENSE in the project root for license information.

const fs = require('node:fs');
const path = require('node:path');
const { Executable } = require('@rushstack/node-core-library');

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

function validateNavigation(node, pagesFolder) {
  if (node.type === 'category' && Array.isArray(node.items)) {
    for (const item of node.items) {
      validateNavigation(item, pagesFolder);
    }
  } else if (node.type === 'doc' && typeof node.id === 'string') {
    const relativePath = node.id.replace(/^pages\//, '');
    const pagePath = path.resolve(pagesFolder, `${relativePath}.md`);
    if (
      !node.id.startsWith('pages/') ||
      path.relative(pagesFolder, pagePath).startsWith('..') ||
      !fs.statSync(pagePath).isFile()
    ) {
      throw new Error(`Invalid generated navigation entry: ${node.id}`);
    }
  } else {
    throw new Error('Generated navigation contains an invalid document or category.');
  }
}

function updateApiDocs(apiJsonFolder, siteFolder) {
  apiJsonFolder = path.resolve(apiJsonFolder);
  siteFolder = path.resolve(siteFolder);
  const packageNames = new Set();
  for (const name of fs.readdirSync(apiJsonFolder).sort()) {
    if (name.endsWith('.api.json')) {
      const model = readJson(path.join(apiJsonFolder, name));
      if (model.kind !== 'Package' || typeof model.name !== 'string' || packageNames.has(model.name)) {
        throw new Error(`Invalid or duplicate API package in ${name}`);
      }

      packageNames.add(model.name);
    }
  }

  if (packageNames.size === 0) {
    throw new Error(`No .api.json packages found in ${apiJsonFolder}`);
  }

  const navigationPath = path.join(siteFolder, 'data/api_nav.json');
  const { items } = readJson(navigationPath);
  if (!Array.isArray(items) || items.length === 0) {
    throw new Error(`Invalid existing API navigation: ${navigationPath}`);
  }

  const missingPackages = items
    .filter(({ id }) => id !== 'pages/index')
    .map(({ label }) => label)
    .filter((name) => typeof name !== 'string' || !packageNames.has(name));
  if (missingPackages.length > 0) {
    throw new Error(`API input is missing documented packages: ${missingPackages.join(', ')}`);
  }

  const packagePath = require.resolve('@microsoft/api-documenter/package.json', { paths: [siteFolder] });
  const { bin } = readJson(packagePath);
  const documenterPath = path.resolve(path.dirname(packagePath), bin['api-documenter']);
  const tempFolder = path.join(siteFolder, 'temp');
  fs.mkdirSync(tempFolder, { recursive: true });
  const stagingFolder = fs.mkdtempSync(path.join(tempFolder, 'api-docs-'));
  const stagedPages = path.join(stagingFolder, 'pages');
  const stagedNavigation = path.join(stagingFolder, 'api_nav.json');
  const pagesFolder = path.join(siteFolder, 'docs/pages');
  const previousPages = path.join(stagingFolder, 'previous-pages');
  const previousNavigation = path.join(stagingFolder, 'previous-navigation.json');
  let pagesMoved = false;
  let preserveBackup = false;
  try {
    const { error, signal, status } = Executable.spawnSync(
      process.execPath,
      [documenterPath, 'generate', '--input-folder', apiJsonFolder, '--output-folder', stagedPages],
      { currentWorkingDirectory: siteFolder, stdio: 'inherit' }
    );
    if (error) {
      throw error;
    }

    if (signal || status !== 0) {
      throw new Error(`API Documenter failed: ${signal ? `signal ${signal}` : `exit code ${status}`}`);
    }

    if (!fs.statSync(path.join(stagedPages, 'index.md')).isFile()) {
      throw new Error('API Documenter did not generate an index page.');
    }

    validateNavigation(readJson(stagedNavigation), stagedPages);
    fs.copyFileSync(navigationPath, previousNavigation);
    fs.renameSync(pagesFolder, previousPages);
    pagesMoved = true;
    fs.renameSync(stagedPages, pagesFolder);
    fs.renameSync(stagedNavigation, navigationPath);
  } catch (error) {
    if (pagesMoved) {
      try {
        fs.rmSync(pagesFolder, { recursive: true, force: true });
        fs.renameSync(previousPages, pagesFolder);
        fs.copyFileSync(previousNavigation, navigationPath);
      } catch (rollbackError) {
        preserveBackup = true;
        throw new AggregateError(
          [error, rollbackError],
          `Could not restore the previous API documentation. Backups remain in ${stagingFolder}`
        );
      }
    }

    throw error;
  } finally {
    if (!preserveBackup) {
      fs.rmSync(stagingFolder, { recursive: true, force: true });
    }
  }
}

if (require.main === module) {
  if (process.argv.length !== 4 || process.argv[2] !== '--api-json-folder' || !process.argv[3]) {
    throw new Error(
      'Usage: rushx update-api-docs --api-json-folder <collected-api-folder>. ' +
        'Use RushStack repo-toolbox collect-project-files --subfolder temp/api to collect a local build.'
    );
  }

  updateApiDocs(process.argv[3], path.resolve(__dirname, '..'));
}

module.exports = { updateApiDocs };
