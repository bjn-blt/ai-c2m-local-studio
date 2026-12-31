# Optional Docker execution

The studio supports an explicitly selected Docker execution mode for plugins
that declare a compatible image and command. All ten first-party engines retain
their ordinary trusted native mode unless their manifest is configured with a
container image. Docker is optional for startup, editing, AI, and native renders.

The studio does not install Docker, start its service, build images, or pull
images. Its availability check runs `docker image inspect` for the configured
image. Rendering uses `--pull=never`, so a missing local image produces an error
instead of a download. Selecting Docker never silently falls back to native
execution, and an available image does not change a native render request into
a container render.

## Configure a selected engine

Use a local Docker daemon running **Linux containers**. On Windows, Docker
Desktop's Linux-container mode is suitable. Set up Docker separately using its
[official installation instructions](https://docs.docker.com/engine/install/).
Review any image before explicitly obtaining or building it; engine runtimes,
fonts, codecs, and libraries must already exist inside that image.

An engine manifest can add:

```json
{
  "docker": {
    "image": "local/c2m-python:1",
    "executable": "python",
    "args": ["/plugin/render.py", "{input}", "{output}"]
  },
  "resource_hints": {
    "memory_mb": 1024
  }
}
```

This is an additional block in a complete engine `plugin.json`, such as a copy
of `plugins/svg-example`. Give a copied plugin a unique ID. The example expects
a separately prepared local image named `local/c2m-python:1` with Python on PATH;
the studio does not create that image. Prefer an immutable image digest when
you need reproducible builds.

`docker.executable` is an executable **inside the image**. Docker arguments use
`{input}`, `{output}`, `{project_dir}`, `{plugin_dir}`, and `{mode}` placeholders.
All paths expand to container paths. Commands are passed as arrays without a
host shell. Additional Docker options, arbitrary mounts, privileged flags,
host-network settings, and host environment forwarding are not accepted in the
manifest's Docker block.

The Docker command is independent of the native command. The image and plugin
must provide any wrapper needed inside the container; the host's Python/Node
SDK runner and separately installed native tool environments are not
automatically copied into an image. The portable declarative SVG example works
with a compatible Python image because its wrapper uses only the standard
library.

After registration, inspect the engine's Docker status in settings. Choose
**Docker** in the execution selector and approve the render. The API equivalent
is an explicit render request:

```json
{
  "approved_native_execution": true,
  "isolation": "docker"
}
```

The approval field retains its existing API name and is required for either
execution mode. A plugin without a Docker configuration, an unavailable local
image/daemon, or an invalid isolation value produces a useful error. Native
execution approval preferences do not automatically switch or approve the
container image.

## Enforced command and filesystem boundaries

Each job starts a disposable container named `studio-<job-id>` with these fixed
controls:

- `--network=none`, with no published ports or host networking.
- A read-only root filesystem.
- All Linux capabilities dropped and `no-new-privileges` enabled.
- At most 128 processes and 2 CPUs.
- A RAM limit from `resource_hints.memory_mb`, defaulting to 1024 MiB and clamped
  to 128–32768 MiB. Docker's configured swap behavior is separate from this RAM
  limit.
- A 256 MiB `/tmp` tmpfs with `noexec` and `nosuid` flags.
- `--rm` and a post-job force-remove cleanup command.

| Container path | Host source | Access |
| --- | --- | --- |
| `/project` | Per-job source snapshot | Read only |
| `/plugin` | Selected plugin's directory | Read only |
| `/output` | This render's artifact directory | Read/write |
| `/output/.work` | Same source snapshot, covering its output-directory alias | Read only |

The fourth mount closes the writable alias that would otherwise exist because
the snapshot lives below the output directory. The studio does not mount your
home, application workspace, Docker socket, credential directories, or other
projects. Host paths containing commas are rejected because Docker's `--mount`
syntax uses comma separators.

The image can read the selected project/assets and plugin files; include only
the files that render needs. Write final artifacts to `{output}` or directly
inside `/output`. Source edits and writes to `/project`, `/plugin`, or the
snapshot alias are denied. Programs that require a writable home/cache directory
must be configured to use `/tmp` or an appropriate location in `/output`.

Timeouts and Stop cancel the local Docker CLI process tree and force-remove the
named container. The container's temporary root/tmpfs state is discarded;
completed artifacts remain in the job directory for history and export. Native
wrapper cleanup commands are not run on the host for Docker jobs.

These flags follow Docker's documented [run options](https://docs.docker.com/reference/cli/docker/container/run)
and [bind-mount access controls](https://docs.docker.com/engine/storage/bind-mounts/).

## Scope and limitations

Docker adds meaningful filesystem, network, capability, and process/resource
containment. Its security depends on the selected image, Docker daemon, host
kernel/VM, and their configuration. Keep them updated and use audited images.
Container isolation does not make arbitrary code or images automatically safe.

The writable output directory has no disk quota. A renderer can consume its
allocated CPU/RAM and create large files in that directory. The image itself
may include files or credentials baked into its layers; the studio cannot
remove those. GPU/display/host-device access and network-enabled rendering are
not offered in this initial mode. Native dependency probes remain separate
approved host executions, even when a subsequent render uses Docker.

The mode expects a local daemon. Remote Docker contexts cannot bind-mount the
client's local project paths in the same way; do not assume that a remote
Docker configuration uploads or safely maps studio projects. Windows-container
images are not supported by these Linux paths and containment options.

## Validation

Command/API tests run without a Docker daemon and verify fixed flags, exact
mounts, read-only snapshot alias, memory bounds, no implicit pulls, missing
dependencies, explicit isolation selection, manifest validation, and container
cleanup arguments:

```powershell
.\.venv\Scripts\python.exe -m pytest tests/test_isolation.py -q
```

Two real integration tests are opt-in. Choose an **already installed** Linux
image containing Python, then run:

```powershell
$env:STUDIO_TEST_DOCKER_IMAGE = 'your-reviewed-local-python-image:tag'
.\.venv\Scripts\python.exe -m pytest tests/test_isolation.py -q
Remove-Item Env:STUDIO_TEST_DOCKER_IMAGE
```

The tests never pull images. They verify a real container render and artifact
download, denied source/plugin/root writes, denied writes through
`/output/.work`, loopback-only network interfaces, and removal of a running
container after cancellation. Without the variable, they explicitly skip.

On the current Windows machine, the actual tests passed with Docker daemon
29.8.2 and the already-local `freqtradeorg/freqtrade:2026.9` image used only as a
Python runtime with its normal entrypoint overridden. No trading application
was started, no host credentials were mounted, no image was downloaded, and
networking was disabled. This existing image was used to validate containment;
it is not a studio dependency or a recommended rendering image.

The isolation suite passed **18 tests** with that explicit image selection.
Without an explicit integration image, the default result is **16 passed,
2 skipped**. These results validate the implemented boundaries on this
environment; they do not establish resistance to every possible container or
kernel vulnerability.
