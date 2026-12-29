# jupyterlab-r-variables

A JupyterLab extension to browse the variables of a kernel, starting with R in
the [xeus-r](https://github.com/jupyter-xeus/xeus-r) kernel: a panel shows
their value, type and size, and opens lists, data frames, environments and
objects to show what they hold.

> [!NOTE]
> An experiment, discussed in
> [r-jupyter/roadmap#4](https://github.com/r-jupyter/roadmap/issues/4).

![The Variables panel next to an R notebook: a data frame, a model, a function, a promise that isn't evaluated, and a list opened to show its elements](docs/panel.png)

## Use

With the R package
[jupyter.variables](https://github.com/r-jupyter/jupyter.variables), loaded by
`library(jupyter.variables)`, the **Variables** panel, in the right area, shows the
variables of the current notebook or console, and follows them as cells run.

- Click a variable, or press the right arrow, to see what it holds.
- Filter by name or type, and sort by clicking on a column.
- Widen the panel to see types and sizes: a narrow one has names and values.
- **Hidden** also shows the variables that start with a dot.

The panel only looks: it never evaluates R's promises and active bindings, and
it can't change the session. It asks the kernel when a cell has run, and only
while it is visible. While a cell runs, R sends what changed after each of its
top-level expressions.

## Install

It is not released yet. See [CONTRIBUTING.md](CONTRIBUTING.md) to build it. It
needs JupyterLab 4, and xeus-r 1.0.0 or later.

## Other kernels

The extension knows nothing of R. Any kernel that speaks the protocol of
[PROTOCOL.md](PROTOCOL.md) can show its variables: the tests in `ui-tests/` do it
in Python, with a few lines over `comm`.

## License

BSD 3-Clause, see [LICENSE](LICENSE).
