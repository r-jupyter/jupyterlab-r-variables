# The variables protocol

Version 1. How a frontend browses the variables of a Jupyter kernel: what a
session holds, and what is in its lists, tables, environments and objects. This
document is the contract between kernels and the frontends that implement it,
starting with this JupyterLab extension. They are released separately.

The protocol knows no language: it is made of
[comm](https://jupyter-client.readthedocs.io/en/latest/messaging.html#custom-messages)
messages with JSON data. The R package
[jupyter.variables](https://github.com/r-jupyter/jupyter.variables) speaks it,
and so does a Python notebook with a few lines over `comm` (see the tests in
`ui-tests/`). It says what the variables are, not how to show them.

## Principles

- **The frontend asks, and the kernel answers.** The frontend knows when a cell
  has run, from the kernel's status, and asks then, if it shows variables at all.
  It can also ask for updates while code runs. A panel that is closed costs the
  kernel nothing, and one that is open slows code down very little.
- **Looking changes nothing.** The kernel describes variables without
  evaluating what isn't evaluated yet, such as R's promises and active
  bindings, or Python's properties. Nothing in this version changes a variable.
- **Descriptions are bounded.** Values are summaries, and what a value holds
  comes in parts, as the frontend asks.

## Transport

The kernel opens a comm to the target `r-jupyter.variables`, for frontends that
announced that they speak the protocol, with the
[frontend capabilities protocol](https://github.com/r-jupyter/hera/blob/main/PROTOCOL.md).
It opens a new comm when a frontend announces it later, as a page that
reloads does, and closes the previous one. A frontend uses a kernel's newest
comm, and ignores the others.

Every page connected to the kernel receives what the kernel sends. A page
recognises the answers to its own requests by their `request`.

## Versions

The kernel opens the comm with the version it speaks, in `version`. A frontend
that doesn't know that version closes the comm with
`{"reason": "unsupported-version", "versions": [1]}`, the versions it speaks,
and one that can't read the data with `{"reason": "invalid"}`.

Fields, methods and kinds a side doesn't know are ignored, so adding an optional
field doesn't need a new version. A change that an older side would misunderstand
does.

## Opening the comm

```json
{
  "version": 1,
  "session": "3f2a19c",
  "scopes": [{ "id": "global", "name": "Global environment", "kind": "global" }]
}
```

- `session` identifies the kernel's process. When a new comm has the same one,
  the frontend can keep what the user expanded.
- `scopes`: where variables are, the default first. There is at least one.
  - `id` identifies the scope in paths.
  - `name` is for people.
  - `kind` is `"global"` for the variables of the session, which cells define,
    `"frame"` for those of a function call, `"package"` for what an attached
    package or a module gives, or `"attached"` for anything else that code finds.
    A frontend shows scopes of other kinds as it shows these.

The kernel can replace the scopes at any time:

```json
{
  "method": "scopes",
  "scopes": [{ "id": "...", "name": "...", "kind": "..." }]
}
```

The frontend then forgets what it knew of the scopes that are gone, and asks
again for the one it shows, which is the first of the new list when its own is
gone, or when the first is a new one. This is how a kernel stopped in a function,
as by a debugger, shows its frame: see [Debugging](#debugging).

## Listing variables

The frontend sends:

```json
{
  "method": "list",
  "request": "a81c-12",
  "hidden": false,
  "nodes": [
    { "path": ["global"], "start": 0, "count": 200 },
    { "path": ["global", "model", "3"], "start": 0, "count": 200 }
  ]
}
```

- `request` identifies the request, among all the pages of the kernel.
- `watch`, optional: asks for [updates while code runs](#updates-while-code-runs).
- `hidden`: whether to include the variables that the language hides by
  convention, such as names that start with a dot in R.
- `nodes`: what to list. Everything the frontend shows is in one request, so
  that the answer is consistent.
  - `path` starts with the `id` of a scope, followed by the `key` of a variable,
    then the `key` of what it holds, and so on. `["global"]` is the scope.
  - `start`, from 0, and `count` say which part. The kernel can give fewer.
    They are 0 and 200 when missing.
- `preview`, optional: asks for more of one variable, see [Previews](#previews).
- `code`, optional: asks which variables cells use, see [Cells](#cells).

The kernel answers, once it is idle:

```json
{
  "method": "list-result",
  "request": "a81c-12",
  "status": "ok",
  "nodes": [
    {
      "path": ["global"],
      "status": "ok",
      "total": 2,
      "start": 0,
      "variables": [
        {
          "key": "cars",
          "name": "cars",
          "kind": "table",
          "type": "data.frame [32 × 11]",
          "value": "mpg, cyl, disp, hp, drat, wt, qsec, vs, am, gear, carb",
          "size": 7208,
          "has_children": true
        },
        {
          "key": "later",
          "name": "later",
          "kind": "promise",
          "type": "promise",
          "value": "",
          "has_children": false
        }
      ]
    },
    { "path": ["global", "model", "3"], "status": "gone" }
  ]
}
```

- `nodes` has an answer for each node of the request, in the same order.
  `"gone"` says that there is nothing at the path anymore, or nothing that can
  be listed without evaluating it.
- `total` is how many variables the node has, of which `variables` are those
  from `start`.

A request the kernel can't read gets
`{"method": "list-result", "request": "...", "status": "error", "message": "..."}`.

### Variables

| Field             | Type    |                                                                                         |
| ----------------- | ------- | --------------------------------------------------------------------------------------- |
| `key`             | string  | Finds the variable in its node. Only the kernel knows what it means                     |
| `name`            | string  | For people: a variable's name, or for example `[[2]]` for an element without one        |
| `kind`            | string  | What it is, in any language, below                                                      |
| `type`            | string  | What it is, in the kernel's language, with its dimensions, such as `int [10]`           |
| `value`           | string  | A summary, plain text on one line, and short: about 100 characters                      |
| `truncated`       | boolean | Whether `value` leaves something out. Optional, false                                   |
| `size`            | number  | In bytes. Optional: missing when it has no size of its own                              |
| `size_is_minimum` | boolean | Whether the size is a lower bound, as measuring it all would take long. Optional, false |
| `has_children`    | boolean | Whether it holds something that can be listed                                           |

The kinds are `null`, `boolean`, `number`, `string`, `bytes`, `vector`, `list`,
`table`, `function`, `environment`, `object`, `code` and `other`, and for what
isn't evaluated, `promise`, `active`, `missing` and `dots`. The `value` of a
`promise` or an `active` is its code, if the kernel can tell. A frontend shows a kind
it doesn't know as `other`.

The protocol never gives `null` a meaning: a field without a value is missing.

## Previews

With `"preview": { "path": ["global", "cars"] }`, a `list` request also asks for
more of one variable than its summary, as for the one that the user selected. The
answer then has a `preview`, and so have the updates that follow it:

```json
{
  "path": ["global", "cars"],
  "status": "ok",
  "kind": "table",
  "rows": 32,
  "columns": 11,
  "content": [
    {
      "name": "mpg",
      "type": "dbl",
      "kind": "number",
      "values": ["21.0", "NA"],
      "missing": [1]
    }
  ],
  "row_names": ["Mazda RX4", "Mazda RX4 Wag"]
}
```

- `status` is `"ok"`, `"gone"` as for nodes, or `"error"`, with a `message`.
- `kind` is `"table"` or `"text"`. A frontend shows no preview of a kind it
  doesn't know.
- A `table` has the first rows of its first columns. `rows` and `columns` say how
  many there are in all, `content` has the columns, and `row_names`, optional, the
  names of these rows. Each column has the `type` and `kind` of its elements, as
  for variables, its `values`, short text on one line, and the positions of the
  values that are `missing`, from 0, optional.
- A `text` has a `text` of several lines, for a font of fixed width: the source of
  a function, a whole string, or an outline of what an object holds. With
  `truncated`, there is more.

The principles hold: a preview evaluates nothing, and is bounded. A kernel that has
no previews ignores the request for one: its answer has none.

## Cells

Which cells define a variable, and which use it? The kernel knows its language,
and the frontend has the cells. With `code`, a `list` request asks:

```json
"code": [
  { "id": "b3d1", "text": "cars <- subset(mtcars, cyl == n)" }
]
```

and the answer says, for each:

```json
"code": [
  { "id": "b3d1", "defines": ["cars"], "uses": ["subset", "mtcars", "cyl", "n"] }
]
```

- `id` is the frontend's, for a cell.
- `defines` has the keys of the variables of the global scope that the code creates
  or changes, and `uses` those that it reads before it defines them. They need not
  exist: the frontend looks there for the variables that it shows.
- The kernel reads the code, and never runs it. So this is a guess, that misses what
  only running the code would tell.
- Code that the kernel can't read has empty arrays.

A frontend sends only the cells that changed since it last asked, and only if it
shows the links. A kernel that doesn't read code gives no `code`, and the frontend
stops asking.

## When to ask

A frontend that shows variables asks:

- when the comm opens;
- when the kernel becomes `idle` after an `execute_request`, from any client. Not
  after other messages: the frontend's own requests also make the kernel busy,
  then idle;
- when the user shows the variables again, after code ran;
- when the user expands something, or asks for more.

It should have one request waiting at a time. A kernel answers between cells: when
all the cells of a notebook run, the answer comes after the last one, and one is
enough.

## Updates while code runs

A kernel reads no message while a cell runs, so a frontend can't ask then. A
`list` request with `watch`, a string that identifies the frontend among all the
pages of the kernel, asks the kernel to send what changes in its nodes while
later code runs:

```json
{ "method": "update", "watch": "a81c", "nodes": [] }
```

`nodes` is as in an answer to the frontend's latest request with this `watch`,
all of them, and replaces what the frontend knew of them.

- Updates are optional. A kernel sends them when it can describe variables
  safely, as between the top-level expressions of a cell in R, never in the
  middle of an evaluation, and only as often as code isn't noticeably slower. It
  sends none when nothing changed. A kernel that doesn't know `watch` ignores it.
- So the frontend still asks when the kernel becomes idle: that answer is the
  state after the cell.
- `{ "method": "unwatch", "watch": "a81c" }` stops them. A frontend sends it when
  it doesn't show these variables anymore. The kernel also stops when it opens a
  new comm, and can forget the frontends that asked the longest ago, as a page
  that closes says nothing.

## Lifecycle

When the kernel restarts or ends, its comm and its variables are gone, and the
frontend forgets them. After a restart the kernel opens a new comm, with another
`session`, once something in it speaks the protocol.

## Debugging

A kernel stopped in a function sends its frames as scopes, innermost first,
then the global one:

```json
{
  "method": "scopes",
  "scopes": [
    { "id": "frame-2", "name": "fit(data)", "kind": "frame" },
    { "id": "frame-1", "name": "run()", "kind": "frame" },
    { "id": "global", "name": "Global environment", "kind": "global" }
  ]
}
```

and the global scope alone when it continues. The ids of frames must not be used
again for other frames of the same session.

Frontends need nothing else.

A stopped kernel is still running a cell, and most read no comm message until it
ends. They can still show where they stopped: before asking the user what to do, the
kernel sends the scopes, then an [update](#updates-while-code-runs) with the variables
of the frames, though the frontend didn't ask for them. It sends them again at each
step. What the variables hold can then only be listed after the cell, when the frames
are gone.

xeus-r does this from version 1.1.0, with the R package jupyter.variables. See
[r-jupyter/roadmap#29](https://github.com/r-jupyter/roadmap/issues/29) for a debugger.
