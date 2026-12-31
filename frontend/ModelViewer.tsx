import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { OBJLoader } from 'three/examples/jsm/loaders/OBJLoader.js';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';

function disposeObject(object: THREE.Object3D) {
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    child.geometry.dispose();
    const materials = Array.isArray(child.material) ? child.material : [child.material];
    materials.forEach((material: THREE.Material) => {
      Object.values(material).forEach((value) => {
        if (value instanceof THREE.Texture) value.dispose();
      });
      material.dispose();
    });
  });
}

export default function ModelViewer({
  url,
  extension = '.stl',
  mime = '',
}: {
  url: string;
  extension?: string;
  mime?: string;
}) {
  const format =
    (
      {
        'model/gltf-binary': '.glb',
        'model/gltf+json': '.gltf',
        'model/stl': '.stl',
        'model/obj': '.obj',
      } as Record<string, string>
    )[mime.toLowerCase().split(';')[0].trim()] || extension.toLowerCase();
  const container = useRef<HTMLDivElement>(null);
  const fit = useRef<() => void>(() => {}),
    wire = useRef<(value: boolean) => void>(() => {});
  const [error, setError] = useState(''),
    [loaded, setLoaded] = useState(false),
    [wireframe, setWireframe] = useState(false);
  useEffect(() => {
    const host = container.current!;
    let renderer: THREE.WebGLRenderer;
    setError('');
    setLoaded(false);
    setWireframe(false);
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true });
    } catch {
      setError('WebGL is unavailable. Export the model to view it in a 3D application.');
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x0b0b0b);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.setAttribute(
      'aria-label',
      '3D model. Drag to orbit, scroll to zoom, right-drag to pan.',
    );
    host.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    const manager = new THREE.LoadingManager();
    const camera = new THREE.PerspectiveCamera(40, 1, 0.01, 10000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    scene.add(new THREE.HemisphereLight(0xffffff, 0x333333, 2.2));
    const keyLight = new THREE.DirectionalLight(0xffffff, 3);
    keyLight.position.set(4, 6, 5);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xffffff, 1.2);
    fillLight.position.set(-4, 1, -3);
    scene.add(fillLight);
    let object: THREE.Object3D | undefined,
      size = 1,
      disposed = false;
    let grid: THREE.GridHelper | undefined;
    const resetCamera = () => {
      const vertical = THREE.MathUtils.degToRad(camera.fov);
      const horizontal = 2 * Math.atan(Math.tan(vertical / 2) * camera.aspect);
      const distance = (size / (2 * Math.sin(Math.min(vertical, horizontal) / 2))) * 1.12;
      camera.position.copy(new THREE.Vector3(1, 0.7, 1).normalize().multiplyScalar(distance));
      camera.near = Math.max(size / 1000, 0.0001);
      camera.far = size * 1000;
      camera.updateProjectionMatrix();
      controls.target.set(0, 0, 0);
      controls.update();
      controls.saveState();
    };
    fit.current = resetCamera;
    wire.current = (value) => {
      object?.traverse((child) => {
        if (!(child instanceof THREE.Mesh)) return;
        (Array.isArray(child.material) ? child.material : [child.material]).forEach(
          (material: THREE.Material & { wireframe?: boolean }) => {
            if ('wireframe' in material) {
              material.wireframe = value;
              material.needsUpdate = true;
            }
          },
        );
      });
    };
    const receive = (loadedObject: THREE.Object3D) => {
      if (disposed) {
        disposeObject(loadedObject);
        return;
      }
      const box = new THREE.Box3().setFromObject(loadedObject);
      if (box.isEmpty()) {
        disposeObject(loadedObject);
        setError('The model contains no visible geometry.');
        return;
      }
      loadedObject.position.sub(box.getCenter(new THREE.Vector3()));
      const dimensions = box.getSize(new THREE.Vector3());
      size = dimensions.length() || 1;
      object = loadedObject;
      scene.add(object);
      grid = new THREE.GridHelper(size * 2, 20, 0x444444, 0x222222);
      grid.position.y = -dimensions.y / 2 - size * 0.003;
      scene.add(grid);
      resetCamera();
      setLoaded(true);
    };
    const fail = () => {
      if (!disposed)
        setError(
          `Could not load this ${format.replace('.', '').toUpperCase()} model. Check its geometry and any referenced assets.`,
        );
    };
    if (format === '.stl') {
      new STLLoader(manager).load(
        url,
        (geometry) => {
          geometry.computeVertexNormals();
          receive(
            new THREE.Mesh(
              geometry,
              new THREE.MeshStandardMaterial({ color: 0xe1e1e1, roughness: 0.5, metalness: 0.08 }),
            ),
          );
        },
        undefined,
        fail,
      );
    } else if (format === '.obj') new OBJLoader(manager).load(url, receive, undefined, fail);
    else if (format === '.glb' || format === '.gltf')
      new GLTFLoader(manager).load(url, (gltf) => receive(gltf.scene), undefined, fail);
    else
      setError(
        'This model format is not supported. Export an STL, OBJ, GLB, or GLTF file to preview it.',
      );
    const resize = () => {
      const width = host.clientWidth,
        height = host.clientHeight;
      if (!width || !height) return;
      renderer.setSize(width, height);
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);
    resize();
    let frame = 0;
    const draw = () => {
      frame = requestAnimationFrame(draw);
      controls.update();
      renderer.render(scene, camera);
    };
    draw();
    return () => {
      disposed = true;
      manager.abort();
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      if (object) disposeObject(object);
      if (grid) {
        grid.geometry.dispose();
        (grid.material as THREE.Material).dispose();
      }
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      fit.current = () => {};
      wire.current = () => {};
    };
  }, [url, format]);
  return (
    <div className="model-viewer">
      <div className="viewer-toolbar">
        <button disabled={!loaded} onClick={() => fit.current()}>
          Fit / reset
        </button>
        <button
          disabled={!loaded}
          aria-pressed={wireframe}
          className={wireframe ? 'active' : ''}
          onClick={() => {
            const next = !wireframe;
            setWireframe(next);
            wire.current(next);
          }}
        >
          Wireframe
        </button>
        <span className="viewer-hint">Drag to orbit · scroll to zoom · right-drag to pan</span>
      </div>
      <div className="model-stage" ref={container}>
        {error ? (
          <div className="model-message empty" role="alert">
            {error}
          </div>
        ) : (
          !loaded && (
            <div className="model-message empty" role="status">
              Loading model…
            </div>
          )
        )}
      </div>
    </div>
  );
}
