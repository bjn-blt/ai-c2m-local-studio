import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { stat, writeFile } from 'node:fs/promises';
import { dirname, basename } from 'node:path';
const arguments_ = process.argv.slice(2);
const operation = arguments_[0] === '--operation' ? arguments_.splice(0, 2)[1] : null;
const [modulePath, input, output, project_dir] = arguments_
  .slice(0, 4)
  .map((value) => resolve(value));
const { Adapter } = await import(pathToFileURL(modulePath).href);
const adapter = new Adapter();
const context = Object.freeze({
  input,
  output,
  project_dir,
  mode: arguments_[4] || 'default',
  settings: JSON.parse(arguments_[5] || '{}'),
});
if (operation) {
  if (
    ![
      'discover',
      'healthCheck',
      'getCapabilities',
      'createProject',
      'validateSource',
      'prepare',
      'render',
      'cancel',
      'collectArtifacts',
      'cleanup',
    ].includes(operation)
  )
    throw new Error('Unknown adapter operation');
  console.log(
    JSON.stringify(
      await adapter[operation]?.(
        ...(['discover', 'healthCheck', 'getCapabilities'].includes(operation) ? [] : [context]),
      ),
    ),
  );
  process.exit(0);
}
const metadata = await adapter.discover?.();
if (metadata && metadata.api_version !== undefined && metadata.api_version !== 1)
  throw new Error('Unsupported programmable adapter API version');
const health = await adapter.healthCheck?.();
if (health && health.available !== true) throw new Error(health.detail || 'Adapter unavailable');
const errors = await adapter.validateSource?.(context);
if (errors?.length) throw new Error(errors.join('; '));
try {
  await adapter.prepare?.(context);
  await adapter.render(context);
  if (!(await stat(output)).isFile()) throw new Error('Output missing');
  const paths = await adapter.collectArtifacts?.(context);
  if (paths?.length) {
    const names = [];
    for (const file of paths) {
      const path = resolve(file);
      if (dirname(path) !== dirname(output) || !(await stat(path)).isFile())
        throw new Error('Collected artifacts must be files in the output directory');
      names.push(basename(path));
    }
    await writeFile(resolve(dirname(output), '.artifacts.json'), JSON.stringify(names));
  }
} finally {
  await adapter.cleanup?.(context);
}
