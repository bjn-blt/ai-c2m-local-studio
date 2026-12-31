/** Version 1 programmable adapter base. A plugin exports an Adapter class. */
export class BaseAdapter {
  discover() { return {api_version: 1}; }
  healthCheck() { return {available: true}; }
  getCapabilities() { return {}; }
  createProject(_context) {}
  validateSource(_context) { return []; }
  prepare(_context) {}
  cancel(_context) {}
  collectArtifacts(context) { return [context.output]; }
  cleanup(_context) {}
  render(_context) { throw new Error('render must be implemented'); }
}
