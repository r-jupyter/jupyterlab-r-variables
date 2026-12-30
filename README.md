# jupyterlab-r-variables

A JupyterLab extension to browse the variables of a kernel, starting with R in
the [xeus-r](https://github.com/jupyter-xeus/xeus-r) kernel: a panel shows
their value, type and size, and opens lists, data frames, environments and
objects to show what they hold.

> [!NOTE]
> An experiment, discussed in
> [r-jupyter/roadmap#4](https://github.com/r-jupyter/roadmap/issues/4).

![The Variables panel next to an R notebook, with the variables in groups: data, values and functions. Under them, the first rows of the selected data frame, with links to the cells that define and use it](docs/panel.png)

## Use

With the R package
[jupyter.variables](https://github.com/r-jupyter/jupyter.variables), loaded by
`library(jupyter.variables)`, the **Variables** panel, in the right area, shows the
variables of the current notebook or console, and follows them as cells run.

- Click a variable, or press the right arrow, to see what it holds.
- The pane at the bottom previews the selected variable: the first rows of a data
  frame, the source of a function, a whole string, or an outline of an object. It
  also links to the cells that define and use it, as their code tells. Close it, or
  show it again with the button at the top.
- Icons tell data frames, lists, vectors, functions, objects and what isn't
  evaluated apart. **Group** shows data, values and functions apart.
- What a cell creates or changes is highlighted for a moment.
- Choose an attached package, at the top, to browse it.
- Filter by `[3]` to see what cell 3 defines, or right-click the cell and choose
  **Show Variables Defined in Cell**.
- Filter by name or type, and sort by clicking on a column.
- Right-click a variable to copy its name or its value.
- Widen the panel to see types and sizes: a narrow one has names and values.
- **Hidden** also shows the variables that start with a dot.

The panel only looks: it never evaluates R's promises and active bindings, and
it can't change the session. It asks the kernel when a cell has run, and only
while it is visible. While a cell runs, R sends what changed after each of its
top-level expressions.

### Where R stops

When R stops at `browser()`, or in a function under `debug()`, the panel shows the
variables of that function, and follows each step. When the function returns, it
goes back to the global environment. What the variables hold can't be opened until
the cell has run. This needs xeus-r 1.1.0.

![A notebook stopped at the prompt of `browser()`, in a function, after four steps. The Variables panel shows the variables of the function, and highlights the one that the last step created](docs/browser.png)

## Install

It is not released yet. See [CONTRIBUTING.md](CONTRIBUTING.md) to build it. It
needs JupyterLab 4, and xeus-r 1.0.0 or later.

## Other kernels

The extension knows nothing of R. Any kernel that speaks the protocol of
[PROTOCOL.md](PROTOCOL.md) can show its variables: the tests in `ui-tests/` do it
in Python, with a few lines over `comm`.

## License

BSD 3-Clause, see [LICENSE](LICENSE).
