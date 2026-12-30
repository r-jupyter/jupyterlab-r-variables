# AGENTS.md

Instructions for coding agents and contributors.

## What this is

The JupyterLab extension `@r-jupyter/jupyterlab-variables` (Python package
`jupyterlab_r_variables`): a panel that shows the variables of a kernel, as a
tree. The R package
[jupyter.variables](https://github.com/r-jupyter/jupyter.variables) speaks the
protocol of [PROTOCOL.md](PROTOCOL.md). Created from the JupyterLab extension
template (`.copier-answers.yml`), through jupyterlab-r-display.

- `src/protocol.ts`: the comm target, the parsing of the kernel's messages, and
  the request that lists variables.
- `src/model.ts`: the variables of each kernel, from its newest comm, what the
  user expanded, and when to ask again.
- `src/panel.ts`: the panel. It asks the model to refresh while it is visible.
- `src/details.ts`: the pane under the variables, with the preview of the selected
  one and links to the cells that define and use it.
- `src/kinds.ts`: the icon and the group of each kind of the protocol.
- `src/jupyterlab.ts`: the kernel of the current widget, whose variables show, the
  cells of the current notebook, and how to tell that code ran.
- `src/capabilities.ts`: tells kernels that the frontend speaks the protocol, on a
  comm of its own, by the frontend capabilities protocol. Kernels open their comm
  only then, so its target is registered first. The same file in all of
  r-jupyter's extensions.
- `src/index.ts`: the plugin; registers the comm target on the kernels of
  notebooks and consoles, and forgets a kernel's variables when it restarts or
  shuts down.

## Build and check

With [pixi](https://pixi.sh): `pixi run build`, `pixi run test` (Jest),
`pixi run lint`, and `pixi run ui-test` (Playwright, `ui-tests/`), which runs
with the Python kernel playing the R package's part, or with R through
`VARIABLES_KERNEL=xr` (see `CONTRIBUTING.md`). Releases: `RELEASE.md`.

`src/__tests__/answers.json` is what jupyter.variables sends, through hera's mock
kernel: generate it again when its descriptions change.

## Invariants

- The frontend asks, and only while the panel is visible. It asks again when an
  `execute_request` is done, never after its own messages, which also make the
  kernel busy and idle.
- The kernel's updates while code runs come on top: they never replace asking
  once it has run.
- Rows are made again at each change: select on `click`, not on `focus`, which
  would replace them before the click that follows.
- One request waits at a time. What happens meanwhile makes the variables stale.
- Keys and paths are the kernel's: never build or interpret one.
- The panel only looks. Nothing in it changes the session.
- The protocol is PROTOCOL.md, here: a change that an older side would
  misunderstand gets a new version (`PROTOCOL_VERSIONS` in `src/protocol.ts`), and
  PROTOCOL.md changes first, with jupyter.variables.
- The protocol never gives `null` a meaning: xeus-r reads comm messages with
  jsonlite's simplification.
- No R here: what to show comes from the kernel.
- The comm target callback must not throw: JupyterLab would close the comm.
