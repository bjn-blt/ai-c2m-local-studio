# Local performance measurements

Measured by `npm run benchmark` on 2026-10-28T18:31:53.191Z. These are observed results from one development machine, not a platform guarantee. The script starts an isolated backend on loopback port 8767, uses a temporary project directory, serves the existing production build, then stops and removes only its temporary data.

Environment: win32 10.0.26300 x64; AMD Ryzen 7 7445HS w/ Radeon 740M Graphics     ; 12 logical CPUs; 15.2 GiB RAM; Node v24.20.0; studio 0.1.0. Build with `npm run build` first. Install the optional test browser with `npm run test:e2e:install`. No native engines or AI models are downloaded by the benchmark.

Backend startup to first successful health response: **883.36 ms**. Production files on disk: **12.84 MiB**, including lazy editor/PDF/model modules and workers. Backend process tree working set/RSS after the requests: **69.21 MiB**. Windows includes the virtual-environment redirector and its Python child; Linux/macOS read the server process RSS.

| Operation | Samples | Median (ms) | P95 (ms) |
| --- | --- | --- | --- |
| health | 30 | 15 | 16.87 |
| engineDiscovery | 5 | 30.17 | 438.87 |
| projectList | 30 | 15.32 | 16.65 |
| svgRenderWith20msPolling | 5 | 132.04 | 139.34 |
| browserDomContentLoaded | 5 | 158.39 | 270.43 |

The SVG render includes a real Python plugin subprocess and polling every 20 ms, so it measures end-to-end completion with polling granularity. Browser timings create a fresh page and wait for DOMContentLoaded plus the React shell; they exclude editor startup until a project is opened. API requests run sequentially. Engine discovery may benefit from the process's dependency cache. The benchmark does not measure Manim/Blender rendering, Ollama latency, concurrent rendering throughput, or sustained CPU utilization.

The editor, PDF renderer/worker, and 3D viewer load on demand. Native engines start only for render requests. The server caches unchanged render inputs and streams status through SSE; automatic preview is debounced. Repeat measurements after changing dependencies, hardware, or the build. Raw measurements are in [performance-results.json](performance-results.json).
