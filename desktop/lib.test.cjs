const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { test } = require('node:test');
const { readSettings, writeJson, migrateData, appUrl, engineKeys } = require('./lib.cjs');

function workspace(t) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'ai-c2m-desktop-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  return directory;
}

function file(directory, name, contents) {
  const filename = path.join(directory, name);
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  fs.writeFileSync(filename, contents);
  return filename;
}

test('missing settings use the stable desktop port and no engine overrides', (t) => {
  const directory = workspace(t);
  assert.deepEqual(readSettings(path.join(directory, 'missing.json')), {
    preferredPort: 18765,
    engineEnvironment: {},
  });
  assert.deepEqual(fs.readdirSync(directory), []);
});

test('settings preserve valid data paths, engine overrides and selected port', (t) => {
  const directory = workspace(t);
  const settings = {
    preferredPort: 65535,
    dataDirectory: path.join(directory, 'Projects with spaces'),
    engineEnvironment: Object.fromEntries([...engineKeys].map((key) => [key, 'configured value'])),
  };
  assert.deepEqual(
    readSettings(file(directory, 'settings.json', JSON.stringify(settings))),
    settings,
  );
  assert.deepEqual(readSettings(file(directory, 'minimum.json', '{"preferredPort":1024}')), {
    preferredPort: 1024,
    engineEnvironment: {},
  });
});

test('settings reject malformed JSON, nonobjects and oversized input', (t) => {
  const directory = workspace(t);
  for (const value of ['{broken', 'null', '[]', '"text"', '1', 'false']) {
    assert.throws(() => readSettings(file(directory, 'settings.json', value)), undefined, value);
  }
  assert.throws(() => readSettings(file(directory, 'large.json', ' '.repeat(65537))), /64 KB/);
});

test('settings reject invalid ports, relative paths and embedded NUL paths', (t) => {
  const directory = workspace(t);
  for (const preferredPort of [0, -1, 1023, 65536, 8765.5, '8765', null, true]) {
    assert.throws(
      () => readSettings(file(directory, 'settings.json', JSON.stringify({ preferredPort }))),
      /preferredPort/,
      String(preferredPort),
    );
  }
  for (const dataDirectory of [
    '',
    'relative/projects',
    23,
    null,
    path.join(directory, 'bad\0path'),
  ]) {
    assert.throws(
      () => readSettings(file(directory, 'settings.json', JSON.stringify({ dataDirectory }))),
      /dataDirectory/,
    );
  }
});

test('settings allow only explicit string engine overrides, never arbitrary process injection', (t) => {
  const directory = workspace(t);
  for (const engineEnvironment of [null, false, 0, '', [], 'text']) {
    assert.throws(
      () => readSettings(file(directory, 'settings.json', JSON.stringify({ engineEnvironment }))),
      /engineEnvironment/,
    );
  }
  for (const engineEnvironment of [
    { PATH: 'arbitrary-runtime' },
    { PYTHONPATH: 'arbitrary-module' },
    { ELECTRON_RUN_AS_NODE: '1' },
    { STUDIO_DATA_DIR: 'arbitrary-data' },
    { STUDIO_BLENDER_BIN: 42 },
    { STUDIO_MANIM_PYTHON: 'bad\0path' },
  ]) {
    assert.throws(
      () => readSettings(file(directory, 'settings.json', JSON.stringify({ engineEnvironment }))),
      /Unsupported engine setting/,
    );
  }
});

test('JSON writes replace a complete document without leaving temporary files', (t) => {
  const directory = workspace(t);
  const filename = path.join(directory, 'profile', 'desktop-settings.json');
  writeJson(filename, { preferredPort: 18765 });
  writeJson(filename, { preferredPort: 18766, engineEnvironment: {} });
  assert.deepEqual(JSON.parse(fs.readFileSync(filename, 'utf8')), {
    preferredPort: 18766,
    engineEnvironment: {},
  });
  assert.deepEqual(fs.readdirSync(path.dirname(filename)), ['desktop-settings.json']);
});

test('navigation remains confined to the exact loopback application origin', () => {
  const origin = 'http://127.0.0.1:18765';
  for (const value of [`${origin}/`, `${origin}/api/projects?id=one`, `${origin}/#settings`]) {
    assert.equal(appUrl(value, origin), true, value);
  }
  for (const value of [
    'http://127.0.0.1:18766/',
    'http://localhost:18765/',
    'https://127.0.0.1:18765/',
    'http://127.0.0.1:18765.example.com/',
    'http://127.0.0.1:18765@evil.example/',
    'http://user:password@127.0.0.1:18765/',
    'http://user@127.0.0.1:18765/',
    'https://example.com/',
    'file:///C:/Windows/system32/cmd.exe',
    'javascript:alert(1)',
    'data:text/html,content',
    '//127.0.0.1:18765/',
    '/relative',
    'not a URL',
  ]) {
    assert.equal(appUrl(value, origin), false, value);
  }
});

test('migration copies complete project data and resets execution trust only in the copy', (t) => {
  const directory = workspace(t);
  const source = path.join(directory, 'workspace', 'studio-data');
  const destination = path.join(directory, 'profile', 'studio-data');
  const project = 'projects/0123456789abcdef0123456789abcdef';
  const manifest = {
    name: 'Existing project',
    settings: { trusted_native: true, quality: 'high' },
  };
  const original = JSON.stringify(manifest, null, 2);
  file(source, `${project}/.studio.json`, original);
  file(source, `${project}/source/main.py`, 'print("preserved")\n');
  const binary = Buffer.from([0, 1, 2, 128, 255]);
  file(source, `${project}/assets/file.bin`, binary);
  fs.mkdirSync(path.join(source, project, 'assets', 'empty'), { recursive: true });
  file(source, 'ai-credentials.json', '{"version":1,"keys":{"scope":"encrypted-blob"}}');
  file(source, 'settings.json', '{"mode":"local"}');

  assert.deepEqual(migrateData(source, destination), { copied: true });
  assert.equal(fs.readFileSync(path.join(source, project, '.studio.json'), 'utf8'), original);
  assert.deepEqual(
    JSON.parse(fs.readFileSync(path.join(destination, project, '.studio.json'), 'utf8')),
    {
      ...manifest,
      settings: { ...manifest.settings, trusted_native: false },
    },
  );
  assert.deepEqual(fs.readFileSync(path.join(destination, project, 'assets/file.bin')), binary);
  assert.equal(
    fs.readFileSync(path.join(destination, project, 'source/main.py'), 'utf8'),
    'print("preserved")\n',
  );
  assert.equal(fs.statSync(path.join(destination, project, 'assets/empty')).isDirectory(), true);
  assert.equal(
    fs.readFileSync(path.join(destination, 'ai-credentials.json'), 'utf8'),
    fs.readFileSync(path.join(source, 'ai-credentials.json'), 'utf8'),
  );
  const record = JSON.parse(
    fs.readFileSync(path.join(destination, 'desktop-migration.json'), 'utf8'),
  );
  assert.equal(record.source, source);
  assert.equal(Number.isNaN(Date.parse(record.copiedAt)), false);
  assert.equal(fs.existsSync(path.join(source, 'desktop-migration.json')), false);
  assert.deepEqual(fs.readdirSync(path.dirname(destination)), ['studio-data']);
});

test('migration never overwrites an existing destination or modifies the source', (t) => {
  const directory = workspace(t);
  const source = path.join(directory, 'source');
  const destination = path.join(directory, 'destination');
  file(source, 'same.txt', 'old workspace');
  file(destination, 'same.txt', 'desktop work');
  assert.deepEqual(migrateData(source, destination), {
    copied: false,
    reason: 'destination-exists',
  });
  assert.equal(fs.readFileSync(path.join(destination, 'same.txt'), 'utf8'), 'desktop work');
  assert.equal(fs.readFileSync(path.join(source, 'same.txt'), 'utf8'), 'old workspace');
  assert.deepEqual(fs.readdirSync(directory).sort(), ['destination', 'source']);
});

test('migration reports a missing source and refuses nested or identical folders', (t) => {
  const directory = workspace(t);
  const source = path.join(directory, 'source');
  const destination = path.join(directory, 'destination');
  assert.deepEqual(migrateData(source, destination), { copied: false, reason: 'source-missing' });
  assert.equal(fs.existsSync(destination), false);
  file(source, 'keep.txt', 'keep');
  for (const [from, to] of [
    [source, source],
    [source, path.join(source, 'child')],
    [source, directory],
  ]) {
    assert.throws(() => migrateData(from, to), /separate/);
  }
  assert.equal(fs.readFileSync(path.join(source, 'keep.txt'), 'utf8'), 'keep');
});

test('migration skips linked directories instead of copying files outside the source', (t) => {
  const directory = workspace(t);
  const source = path.join(directory, 'source');
  const destination = path.join(directory, 'destination');
  const outside = path.join(directory, 'outside');
  file(source, 'ordinary.txt', 'copy');
  file(outside, 'private.txt', 'do not copy');
  fs.symlinkSync(
    outside,
    path.join(source, 'linked'),
    process.platform === 'win32' ? 'junction' : 'dir',
  );
  assert.deepEqual(migrateData(source, destination), { copied: true });
  assert.equal(fs.existsSync(path.join(destination, 'linked')), false);
  assert.equal(fs.readFileSync(path.join(destination, 'ordinary.txt'), 'utf8'), 'copy');
  assert.equal(fs.lstatSync(path.join(source, 'linked')).isSymbolicLink(), true);
  assert.equal(fs.readFileSync(path.join(outside, 'private.txt'), 'utf8'), 'do not copy');
});

test('malformed project metadata rolls migration back without exposing partial data', (t) => {
  const directory = workspace(t);
  const source = path.join(directory, 'source');
  const destination = path.join(directory, 'profile', 'studio-data');
  file(source, 'projects/project/.studio.json', '{broken');
  file(source, 'projects/project/main.py', 'source still exists');
  assert.throws(() => migrateData(source, destination), SyntaxError);
  assert.equal(fs.existsSync(destination), false);
  assert.deepEqual(fs.readdirSync(path.dirname(destination)), []);
  assert.equal(
    fs.readFileSync(path.join(source, 'projects/project/.studio.json'), 'utf8'),
    '{broken',
  );
  assert.equal(
    fs.readFileSync(path.join(source, 'projects/project/main.py'), 'utf8'),
    'source still exists',
  );
});
