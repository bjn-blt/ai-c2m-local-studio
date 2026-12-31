import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { readFile } from 'node:fs/promises';

const headers = { 'X-Studio-Request': '1' };
let projectSequence = 0;
async function create(
  request: APIRequestContext,
  engine: string,
  source: string,
  files: Record<string, Buffer | string>,
) {
  const created = await request.post('/api/projects', {
    headers,
    data: { engine, name: `E2E ${engine} imported assets ${++projectSequence}` },
  });
  expect(created.ok(), await created.text()).toBeTruthy();
  const project: { id: string; name: string; entrypoint: string } = await created.json();
  for (const [path, data] of Object.entries(files)) {
    const uploaded = await request.post(
      `/api/projects/${project.id}/assets?path=${encodeURIComponent(path)}`,
      {
        headers: { ...headers, 'Content-Type': 'application/octet-stream' },
        data: typeof data === 'string' ? Buffer.from(data) : data,
      },
    );
    expect(uploaded.ok(), await uploaded.text()).toBeTruthy();
  }
  const original = await (
    await request.get(`/api/projects/${project.id}/file?path=${project.entrypoint}`)
  ).json();
  const saved = await request.put(`/api/projects/${project.id}/file`, {
    headers,
    data: { path: project.entrypoint, content: source, revision: original.revision },
  });
  expect(saved.ok(), await saved.text()).toBeTruthy();
  const rendered = await request.post(`/api/projects/${project.id}/render`, {
    headers,
    data: { approved_native_execution: true },
  });
  expect(rendered.ok(), await rendered.text()).toBeTruthy();
  const { id } = await rendered.json();
  await expect
    .poll(async () => (await (await request.get(`/api/jobs/${id}`)).json()).status)
    .toBe('succeeded');
  return project;
}
async function open(page: Page, name: string) {
  await page.goto('/');
  await page.getByRole('button', { name: 'Open project', exact: true }).click();
  await page.getByRole('button', { name: new RegExp(name) }).click();
  return page.frameLocator('iframe[title="Interactive preview"]');
}
function wav() {
  const samples = 8820,
    result = Buffer.alloc(44 + samples * 2);
  result.write('RIFF');
  result.writeUInt32LE(result.length - 8, 4);
  result.write('WAVEfmt ', 8);
  result.writeUInt32LE(16, 16);
  result.writeUInt16LE(1, 20);
  result.writeUInt16LE(1, 22);
  result.writeUInt32LE(44100, 24);
  result.writeUInt32LE(88200, 28);
  result.writeUInt16LE(2, 32);
  result.writeUInt16LE(16, 34);
  result.write('data', 36);
  result.writeUInt32LE(samples * 2, 40);
  for (let index = 0; index < samples; index++)
    result.writeInt16LE(
      Math.round(Math.sin((index * Math.PI * 880) / 44100) * 16000),
      44 + index * 2,
    );
  return result;
}
function model() {
  const positions = Buffer.alloc(36);
  [-0.5, -0.5, 0, 0.5, -0.5, 0, 0, 0.5, 0].forEach((value, index) =>
    positions.writeFloatLE(value, index * 4),
  );
  return JSON.stringify({
    asset: { version: '2.0' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [
      {
        byteLength: 36,
        uri: `data:application/octet-stream;base64,${positions.toString('base64')}`,
      },
    ],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [-0.5, -0.5, 0],
        max: [0.5, 0.5, 0],
      },
    ],
  });
}

test('Three imports a PNG, embedded GLTF, font and typed helper into a working WebGL scene', async ({
  page,
  request,
}) => {
  const png = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 2;
    const context = canvas.getContext('2d')!;
    context.fillStyle = 'white';
    context.fillRect(0, 0, 2, 2);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const project = await create(
    request,
    'three',
    `import * as THREE from 'three';
import {GLTFLoader} from 'three/examples/jsm/loaders/GLTFLoader.js';
import image from './assets/tile.png';
import model from './assets/triangle.gltf';
import fontUrl from './assets/icons.ttf';
import {side} from './lib/layout.ts';
async function start() {
  const texture = await new THREE.TextureLoader().loadAsync(image);
  const loaded = await new GLTFLoader().loadAsync(model);
  const font = await new FontFace('StudioIcons', 'url(' + fontUrl + ')').load();
  document.fonts.add(font);
  const renderer = new THREE.WebGLRenderer({preserveDrawingBuffer:true});
  renderer.setSize(320,240); document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  scene.add(new THREE.Mesh(new THREE.PlaneGeometry(side,side), new THREE.MeshBasicMaterial({map:texture})));
  const camera = new THREE.PerspectiveCamera(45,4/3,.1,10); camera.position.z=3;
  renderer.render(scene,camera);
  document.body.dataset.assets = loaded.scene.children.length && texture.image.width === 2 && font.status === 'loaded' ? 'ready' : 'failed';
  try { await fetch('https://example.com/studio-network-must-remain-blocked'); document.body.dataset.network = 'allowed'; }
  catch { document.body.dataset.network = 'blocked'; }
}
start().catch(error => {document.body.dataset.assets='failed'; throw error;});`,
    {
      'assets/tile.png': Buffer.from(png, 'base64'),
      'assets/triangle.gltf': model(),
      'assets/icons.ttf': await readFile(
        'node_modules/monaco-editor/esm/vs/base/browser/ui/codicons/codicon/codicon.ttf',
      ),
      'lib/layout.ts': 'export const side: number = 2;',
    },
  );
  const frame = await open(page, project.name);
  await expect(frame.locator('body')).toHaveAttribute('data-assets', 'ready');
  await expect(frame.locator('body')).toHaveAttribute('data-network', 'blocked');
  expect(
    await frame.locator('canvas').evaluate((element) => {
      const canvas = element as HTMLCanvasElement;
      const gl = canvas.getContext('webgl2')!;
      const pixel = new Uint8Array(4);
      gl.readPixels(160, 120, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
      return pixel[0];
    }),
  ).toBeGreaterThan(200);
});

test('Tone imports a local WAV and renders real non-silent sampled audio', async ({
  page,
  request,
}) => {
  const project = await create(
    request,
    'tone',
    `import * as Tone from 'tone';
import sample from './assets/note.wav';
export const duration = .3;
export const channels = 1;
export default async function () {
  const player = new Tone.Player().toDestination();
  await player.load(sample);
  player.start(0);
}`,
    { 'assets/note.wav': wav() },
  );
  const frame = await open(page, project.name);
  await expect(frame.locator('body')).toHaveAttribute('data-state', 'ready');
  expect(Number(await frame.locator('body').getAttribute('data-peak'))).toBeGreaterThan(0.1);
  await frame.getByRole('button', { name: 'Save WAV to studio', exact: true }).click();
  await expect(page.locator('.media-stage audio')).toBeVisible();
});

test('Motion Canvas imports an SVG and typed scene helper into rendered canvas pixels', async ({
  page,
  request,
}) => {
  const project = await create(
    request,
    'motion-canvas',
    `import {makeScene2D, Img} from '@motion-canvas/2d';
import {waitFor} from '@motion-canvas/core';
import image from './assets/panel.svg';
import {side} from './lib/layout.ts';
export const settings = {width:320,height:240,fps:15};
export default makeScene2D(function* (view) {
  view.add(<Img src={image} width={side} height={side}/>);
  yield* waitFor(1);
});`,
    {
      'assets/panel.svg':
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="white"/></svg>',
      'lib/layout.ts': 'export const side: number = 160;',
    },
  );
  const frame = await open(page, project.name);
  await expect(frame.locator('body')).toHaveAttribute('data-state', 'ready');
  await expect
    .poll(() =>
      frame.locator('canvas').evaluate((element) => {
        const canvas = element as HTMLCanvasElement;
        return canvas.getContext('2d')!.getImageData(160, 120, 1, 1).data[0];
      }),
    )
    .toBeGreaterThan(200);
});

test('Three reports asynchronous asset failures instead of leaving an unexplained blank preview', async ({
  page,
  request,
}) => {
  const project = await create(
    request,
    'three',
    "Promise.reject(new Error('studio-async-asset-error'));",
    {},
  );
  const frame = await open(page, project.name);
  await expect(frame.locator('#error')).toHaveText('studio-async-asset-error');
});
