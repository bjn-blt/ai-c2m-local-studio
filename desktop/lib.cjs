const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const engineKeys = new Set([
  'STUDIO_MANIM_PYTHON',
  'STUDIO_MANIM_BIN',
  'STUDIO_BLENDER_BIN',
  'STUDIO_FFMPEG_BIN',
  'STUDIO_TYPST_BIN',
  'STUDIO_TYPST_PYTHON',
  'STUDIO_MERMAID_BIN',
  'STUDIO_CHROMIUM_BIN',
  'STUDIO_OPENSCAD_BIN',
  'STUDIO_PLUGIN_DIRS',
]);

function readSettings(filename) {
  if (!fs.existsSync(filename)) return { preferredPort: 18765, engineEnvironment: {} };
  if (fs.statSync(filename).size > 65536) throw new Error('Desktop settings exceed 64 KB.');
  const value = JSON.parse(fs.readFileSync(filename, 'utf8'));
  if (!value || Array.isArray(value) || typeof value !== 'object')
    throw new Error('Invalid desktop settings.');
  if (
    value.preferredPort !== undefined &&
    (!Number.isInteger(value.preferredPort) ||
      value.preferredPort < 1024 ||
      value.preferredPort > 65535)
  ) {
    throw new Error('Desktop preferredPort must be between 1024 and 65535.');
  }
  if (
    value.dataDirectory !== undefined &&
    (typeof value.dataDirectory !== 'string' ||
      value.dataDirectory.includes('\0') ||
      !path.isAbsolute(value.dataDirectory))
  ) {
    throw new Error('Desktop dataDirectory must be an absolute folder path.');
  }
  const environment = value.engineEnvironment === undefined ? {} : value.engineEnvironment;
  if (!environment || typeof environment !== 'object' || Array.isArray(environment))
    throw new Error('Invalid engineEnvironment settings.');
  for (const [key, item] of Object.entries(environment)) {
    if (!engineKeys.has(key) || typeof item !== 'string' || item.includes('\0'))
      throw new Error(`Unsupported engine setting: ${key}`);
  }
  return { ...value, preferredPort: value.preferredPort || 18765, engineEnvironment: environment };
}

function writeJson(filename, value) {
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  const temporary = `${filename}.${randomUUID()}.tmp`;
  try {
    fs.writeFileSync(temporary, JSON.stringify(value, null, 2) + '\n');
    fs.renameSync(temporary, filename);
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function within(parent, child) {
  const relative = path.relative(parent, child);
  return (
    relative === '' ||
    (!relative.startsWith(`..${path.sep}`) && relative !== '..' && !path.isAbsolute(relative))
  );
}

function migrateData(source, destination) {
  source = path.resolve(source);
  destination = path.resolve(destination);
  if (within(source, destination) || within(destination, source))
    throw new Error('Migration folders must be separate.');
  if (!fs.existsSync(source)) return { copied: false, reason: 'source-missing' };
  if (fs.existsSync(destination)) return { copied: false, reason: 'destination-exists' };
  fs.mkdirSync(path.dirname(destination), { recursive: true });
  const staged = `${destination}.migration-${randomUUID()}`;
  try {
    fs.cpSync(source, staged, {
      recursive: true,
      filter: (file) => !fs.lstatSync(file).isSymbolicLink(),
    });
    const projects = path.join(staged, 'projects');
    if (fs.existsSync(projects)) {
      for (const directory of fs.readdirSync(projects, { withFileTypes: true })) {
        if (!directory.isDirectory()) continue;
        const manifest = path.join(projects, directory.name, '.studio.json');
        if (!fs.existsSync(manifest)) continue;
        const value = JSON.parse(fs.readFileSync(manifest, 'utf8'));
        if (value.settings) value.settings.trusted_native = false;
        writeJson(manifest, value);
      }
    }
    fs.writeFileSync(
      path.join(staged, 'desktop-migration.json'),
      JSON.stringify({ copiedAt: new Date().toISOString(), source }, null, 2),
    );
    fs.renameSync(staged, destination);
    return { copied: true };
  } finally {
    // This unique staging directory was created above, never a user-selected folder.
    fs.rmSync(staged, { recursive: true, force: true });
  }
}

function appUrl(value, origin) {
  try {
    const url = new URL(value);
    return url.origin === origin && url.protocol === 'http:' && !url.username && !url.password;
  } catch {
    return false;
  }
}

module.exports = { readSettings, writeJson, migrateData, appUrl, engineKeys };
