import { expect, test } from '@jupyterlab/galata';
import type { IJupyterLabPageFixture } from '@jupyterlab/galata';

/**
 * The extension follows the protocol, not R. These tests run with R and
 * jupyter.variables, in the xeus-r kernel:
 *
 *   VARIABLES_KERNEL=xr jlpm playwright test
 *
 * (the test of stopped code needs xeus-r 1.1.0),
 * and, by default, with the Python kernel, which JupyterLab installs, and
 * plays the R package's part with a few lines over `comm`.
 */
const KERNEL = process.env.VARIABLES_KERNEL ?? 'python3';

const STEPS = [
  'setup',
  'assign',
  'change',
  'remove',
  'count',
  'slow',
  'stop',
  'fail'
] as const;
type Step = (typeof STEPS)[number];

/** The same steps, in each language. */
const CODE: Record<string, Record<Step, string>> = {
  python3: {
    setup: [
      'from comm import create_comm',
      '_asked = 0',
      'def _describe(key, name, x):',
      '    kinds = {int: "number", str: "string", list: "list", dict: "list"}',
      '    return {"key": key, "name": name,',
      '            "kind": kinds.get(type(x), "other"),',
      '            "type": type(x).__name__, "value": repr(x)[:100],',
      '            "size": x.__sizeof__(),',
      '            "has_children": isinstance(x, (list, dict)) and len(x) > 0}',
      'def _items(x):',
      '    if isinstance(x, dict):',
      '        return [(k, k, v) for k, v in x.items()]',
      '    return [(str(i), f"[{i}]", v) for i, v in enumerate(x)]',
      'def _node(node):',
      '    path = node["path"]',
      '    if path[0] != "global":',
      '        return {"path": path, "status": "gone"}',
      '    x = {k: v for k, v in sorted(globals().items())',
      '         if k in ("answer", "model", "words")}',
      '    for key in path[1:]:',
      '        found = [v for k, _, v in _items(x) if k == key]',
      '        if not found:',
      '            return {"path": path, "status": "gone"}',
      '        x = found[0]',
      '    items = _items(x)',
      '    return {"path": path, "status": "ok", "total": len(items),',
      '            "start": node["start"], "variables": [_describe(*item)',
      '            for item in items[node["start"]:][:node["count"]]]}',
      'def _on_msg(msg):',
      '    global _asked, _view',
      '    data = msg["content"]["data"]',
      '    if data["method"] != "list":',
      '        return',
      '    _asked += 1',
      '    _view = data',
      '    result = {"method": "list-result", "request": data["request"],',
      '              "status": "ok",',
      '              "nodes": [_node(node) for node in data["nodes"]]}',
      '    if "preview" in data:',
      '        path = data["preview"]["path"]',
      '        result["preview"] = {"path": path, "status": "ok",',
      '            "kind": "text", "text": repr(globals().get(path[1]))}',
      '    if "code" in data:',
      '        result["code"] = [{"id": cell["id"], "defines": [',
      '            name for name in ("answer", "model", "words")',
      '            if f"{name} = " in cell["text"]], "uses": [',
      '            name for name in ("model",)',
      '            if f"{name}[" in cell["text"]]} for cell in data["code"]]',
      '    _comm.send(result)',
      '_comm = create_comm(target_name="r-jupyter.variables", data={',
      '    "version": 1, "session": "py",',
      '    "scopes": [{"id": "global", "name": "Global", "kind": "global"}]})',
      '_comm.on_msg(_on_msg)'
    ].join('\n'),
    assign: [
      'answer = 42',
      'model = {"name": "fit", "coef": [1.5, 2.5]}',
      'words = [str(i) for i in range(300)]'
    ].join('\n'),
    change: 'model["coef"][1] = 99.5',
    remove: 'del model',
    count: 'print("asked", _asked)',
    slow: [
      'import time',
      'answer = 44',
      '_comm.send({"method": "update", "watch": _view["watch"],',
      '            "nodes": [_node(node) for node in _view["nodes"]]})',
      'time.sleep(8)',
      'answer = 45'
    ].join('\n'),
    stop: [
      '_global = {"id": "global", "name": "Global", "kind": "global"}',
      '_frame = {"id": "frame-1", "name": "fit()", "kind": "frame"}',
      'for total in (3, 4):',
      '    _comm.send({"method": "scopes", "scopes": [_frame, _global]})',
      '    _comm.send({"method": "update", "watch": _view["watch"], "nodes": [',
      '        {"path": ["frame-1"], "status": "ok", "total": 1, "start": 0,',
      '         "variables": [_describe("total", "total", total)]}]})',
      '    input("Browse> ")',
      '_comm.send({"method": "scopes", "scopes": [_global]})'
    ].join('\n'),
    fail: 'late = 1; answer = 43; raise ValueError("no")'
  },
  xr: {
    setup: 'library(jupyter.variables)',
    assign: [
      'answer <- 42',
      'cars <- datasets::mtcars',
      'model <- list(name = "fit", coef = c(1.5, 2.5))',
      'words <- as.character(0:299)',
      'delayedAssign("later", stop("evaluated"))'
    ].join('\n'),
    change: 'model$coef[2] <- 99.5',
    remove: 'rm(model)',
    count: 'cat("asked 0")',
    slow: 'answer <- 44\nSys.sleep(8)\nanswer <- 45',
    stop: [
      'fit <- function(data, unused) {',
      '  total <- 3',
      '  browser()',
      '  total <- 4; browser()',
      '  total',
      '}',
      'fit(1, stop("evaluated"))'
    ].join('\n'),
    fail: 'answer <- 43; stop("no")'
  }
};

const panel = (page: IJupyterLabPageFixture) =>
  page.locator('#r-jupyter-variables');
/** The row of a variable, by the keys of its path. */
const row = (page: IJupyterLabPageFixture, ...path: string[]) =>
  panel(page).locator(
    `.jp-r-Variable[data-id='${JSON.stringify(['global', ...path])}']`
  );
const coef = (page: IJupyterLabPageFixture) =>
  KERNEL === 'xr' ? row(page, 'model', '2') : row(page, 'model', 'coef');
const second = (page: IJupyterLabPageFixture) =>
  KERNEL === 'xr'
    ? row(page, 'model', '2', '2')
    : row(page, 'model', 'coef', '1');

/** The cells of the current notebook. */
const cells = (page: IJupyterLabPageFixture) =>
  page.locator('.jp-NotebookPanel:not(.lm-mod-hidden) .jp-Cell');

/** Opens a notebook with a cell for each step, on a new kernel. */
async function openNotebook(page: IJupyterLabPageFixture, tmpPath: string) {
  const notebook = {
    cells: STEPS.map(step => ({
      cell_type: 'code',
      execution_count: null,
      metadata: {},
      outputs: [],
      source: CODE[KERNEL][step]
    })),
    metadata: { kernelspec: { name: KERNEL, display_name: KERNEL } },
    nbformat: 4,
    nbformat_minor: 5
  };
  const name = 'variables.ipynb';
  await page.contents.uploadContent(
    JSON.stringify(notebook),
    'text',
    `${tmpPath}/${name}`
  );
  await page.notebook.openByPath(`${tmpPath}/${name}`);
  await page.notebook.activate(name);
}

async function showPanel(page: IJupyterLabPageFixture) {
  await page.evaluate(() => {
    (window as any).jupyterapp.shell.activateById('r-jupyter-variables');
  });
  await expect(panel(page)).toBeVisible();
}

/** Runs the cell of a step, and waits for it. */
async function run(page: IJupyterLabPageFixture, step: Step) {
  const index = STEPS.indexOf(step);
  const prompt = cells(page).nth(index).locator('.jp-InputPrompt');
  await page.notebook.selectCells(index);
  await page.keyboard.press('Control+Enter');
  await expect(prompt).toHaveText(/^\[\d+\]:$/, { timeout: 60000 });
}

test.use({ autoGoto: true });

test('browse variables, as code changes them', async ({ page, tmpPath }) => {
  test.setTimeout(120000);
  await openNotebook(page, tmpPath);
  await showPanel(page);
  await expect(panel(page)).toContainText('No variables to show');

  await run(page, 'setup');
  await expect(panel(page)).toContainText('No variables.');
  await run(page, 'assign');
  await expect(row(page, 'answer')).toContainText('42');
  if (KERNEL === 'xr') {
    await expect(row(page, 'later')).toContainText('promise');
  }

  await row(page, 'model').locator('td').first().click();
  await expect(coef(page)).toContainText('1.5');
  await coef(page).locator('td').first().click();
  await expect(second(page)).toContainText('2.5');

  // What is expanded follows, deep in a value too.
  await run(page, 'change');
  await expect(second(page)).toContainText('99.5');
  await run(page, 'remove');
  await expect(row(page, 'model')).toHaveCount(0);
  await expect(second(page)).toHaveCount(0);

  // Also when the code fails.
  await run(page, 'fail');
  await expect(row(page, 'answer')).toContainText('43');
});

test('the panel follows while a cell runs', async ({ page, tmpPath }) => {
  test.setTimeout(120000);
  await openNotebook(page, tmpPath);
  await showPanel(page);
  await run(page, 'setup');
  await run(page, 'assign');
  await expect(row(page, 'answer')).toContainText('42');

  const index = STEPS.indexOf('slow');
  const prompt = cells(page).nth(index).locator('.jp-InputPrompt');
  await page.notebook.selectCells(index);
  await page.keyboard.press('Control+Enter');
  await expect(row(page, 'answer')).toContainText('44');
  await expect(prompt).toHaveText('[*]:');
  await expect(row(page, 'answer')).toContainText('45', { timeout: 20000 });
});

test('the panel shows where code stopped, and follows', async ({
  page,
  tmpPath
}) => {
  test.setTimeout(120000);
  await openNotebook(page, tmpPath);
  await showPanel(page);
  await run(page, 'setup');
  await run(page, 'assign');
  await expect(row(page, 'answer')).toContainText('42');

  const cell = cells(page).nth(STEPS.indexOf('stop'));
  const total = panel(page).locator(`.jp-r-Variable[data-id*='"total"']`);
  // The box of an earlier answer can still be there.
  const input = cell.locator('input.jp-Stdin-input').last();
  await page.notebook.selectCells(STEPS.indexOf('stop'));
  await page.keyboard.press('Control+Enter');

  // While the code waits for an answer.
  await expect(input).toBeVisible();
  await expect(total).toContainText('3');
  await expect(row(page, 'answer')).toHaveCount(0);
  if (KERNEL === 'xr') {
    await expect(panel(page)).toContainText('stop("evaluated")');
  }
  await expect(cell.locator('.jp-InputPrompt')).toHaveText('[*]:');
  await input.fill('c');
  await input.press('Enter');
  await expect(total).toContainText('4');
  await expect(input).toHaveValue('');

  // Then the global variables again.
  await input.fill('c');
  await input.press('Enter');
  await expect(row(page, 'answer')).toContainText('42');
  await expect(total).toHaveCount(0);
});

test('large vectors come in parts', async ({ page, tmpPath }) => {
  test.setTimeout(120000);
  await openNotebook(page, tmpPath);
  await showPanel(page);
  await run(page, 'setup');
  await run(page, 'assign');
  const last = row(page, 'words', KERNEL === 'xr' ? '300' : '299');
  await row(page, 'words').locator('td').first().click();
  await expect(panel(page)).toContainText('Show more (100 more)');
  await expect(last).toHaveCount(0);
  await panel(page).getByText('Show more').click();
  await expect(last).toContainText('299');

  await panel(page).getByRole('searchbox').fill('answ');
  await expect(row(page, 'answer')).toBeVisible();
  await expect(row(page, 'words')).toHaveCount(0);
});

test('a hidden panel asks for nothing, and catches up', async ({
  page,
  tmpPath
}) => {
  test.setTimeout(120000);
  await openNotebook(page, tmpPath);
  await run(page, 'setup');
  await run(page, 'assign');
  await run(page, 'count');
  await expect(
    cells(page).nth(STEPS.indexOf('count')).locator('.jp-OutputArea-output')
  ).toContainText('asked 0');
  await showPanel(page);
  await expect(row(page, 'answer')).toContainText('42');
});

test('the variables come back when the page reloads, not after a restart', async ({
  page,
  tmpPath
}) => {
  test.skip(KERNEL !== 'xr', 'the Python kernel hears of no frontend');
  test.setTimeout(120000);
  await openNotebook(page, tmpPath);
  await showPanel(page);
  await run(page, 'setup');
  await run(page, 'assign');
  await expect(row(page, 'answer')).toContainText('42');

  await page.notebook.save();
  await page.reload({ waitForIsReady: false });
  await page.notebook.openByPath(`${tmpPath}/variables.ipynb`);
  await page.notebook.activate('variables.ipynb');
  await showPanel(page);
  await expect(row(page, 'answer')).toContainText('42', { timeout: 20000 });

  // Galata answers requests about kernels itself, and a restart fails.
  await page.unrouteAll({ behavior: 'ignoreErrors' });
  await page.evaluate(async () => {
    const widget = (window as any).jupyterapp.shell.currentWidget;
    await widget.sessionContext.session.kernel.restart();
  });
  await expect(panel(page)).toContainText('No variables to show');
  await run(page, 'setup');
  await expect(panel(page)).toContainText('No variables.');
});

test('variables have an icon and a group, and changes are highlighted', async ({
  page,
  tmpPath
}) => {
  test.setTimeout(120000);
  await openNotebook(page, tmpPath);
  await showPanel(page);
  await run(page, 'setup');
  await run(page, 'assign');
  await expect(row(page, 'answer')).toContainText('42');
  await expect(row(page, 'answer').locator('svg')).toBeVisible();
  await expect(panel(page).locator('.jp-r-VariablesTable-group')).toHaveText([
    'Data',
    'Values'
  ]);

  const changed = panel(page).locator('.jp-r-Variable.jp-mod-changed');
  await page.waitForTimeout(2500);
  await page.notebook.selectCells(STEPS.indexOf('fail'));
  await page.keyboard.press('Control+Enter');
  await expect(changed.filter({ hasText: 'answer' })).toHaveCount(1);
  await expect(changed.filter({ hasText: 'model' })).toHaveCount(0);
  await expect(changed).toHaveCount(0);
});

test('a menu copies the name of a variable', async ({ page, tmpPath }) => {
  test.setTimeout(120000);
  await openNotebook(page, tmpPath);
  await showPanel(page);
  await run(page, 'setup');
  await run(page, 'assign');
  await row(page, 'answer').click({ button: 'right' });
  const menu = page.locator('.lm-Menu');
  await expect(menu.getByText('Copy Value')).toBeVisible();
  await menu.getByText('Copy Name').click();
  await expect(menu).toHaveCount(0);
});

test('attached packages are browsed too', async ({ page, tmpPath }) => {
  test.skip(KERNEL !== 'xr', 'the Python kernel here has one scope');
  test.setTimeout(120000);
  await openNotebook(page, tmpPath);
  await showPanel(page);
  await run(page, 'setup');
  await panel(page)
    .locator('.jp-r-VariablesPanel-scope')
    .selectOption('package:base');
  await panel(page).getByRole('searchbox').fill('abbreviate');
  await expect(
    panel(page).locator('.jp-r-Variable', { hasText: 'abbreviate' })
  ).toBeVisible();
  await expect(panel(page)).not.toContainText('lazyLoadDBfetch');
});

test('the selected variable has a preview, and links to its cells', async ({
  page,
  tmpPath
}) => {
  test.setTimeout(120000);
  await openNotebook(page, tmpPath);
  await showPanel(page);
  await run(page, 'setup');
  await run(page, 'assign');
  const details = panel(page).locator('.jp-r-VariableDetails');
  await expect(details).toBeHidden();

  await row(page, 'answer').locator('td').nth(1).click();
  await expect(row(page, 'answer')).toHaveAttribute('aria-selected', 'true');
  await expect(details.locator('pre')).toHaveText('42');
  // By a click on its name, which also expands it.
  await row(page, 'model').locator('td').first().click();
  await expect(coef(page)).toBeVisible();
  await expect(details.locator('pre')).toContainText('2.5');

  // It follows the code.
  await run(page, 'change');
  await expect(details.locator('pre')).toContainText('99.5');

  const links = details.locator('.jp-r-VariableDetails-links');
  await expect(links.first()).toContainText('Defined in [2]');
  await expect(links.last()).toContainText('Used in [3]');
  await links.first().getByRole('button').first().click();
  await expect(cells(page).nth(STEPS.indexOf('assign'))).toHaveClass(
    /jp-mod-active/
  );

  await details.getByTitle('Close the preview').click();
  await expect(details).toBeHidden();
  await panel(page).getByTitle('Preview the selected variable').click();
  await expect(details).toBeVisible();
});

test('a data frame shows its first rows', async ({ page, tmpPath }) => {
  test.skip(KERNEL !== 'xr', 'the Python kernel here has no tables');
  test.setTimeout(120000);
  await openNotebook(page, tmpPath);
  await showPanel(page);
  await run(page, 'setup');
  await run(page, 'assign');
  await row(page, 'cars').locator('td').nth(1).click();
  const table = panel(page).locator('.jp-r-VariableDetails-table');
  await expect(table.locator('tbody tr')).toHaveCount(32);
  await expect(table).toContainText('Mazda RX4');
});

test('the menu of a cell shows what it defines', async ({ page, tmpPath }) => {
  test.setTimeout(120000);
  await openNotebook(page, tmpPath);
  await showPanel(page);
  await run(page, 'setup');
  await run(page, 'assign');
  await run(page, 'change');
  const cell = cells(page).nth(STEPS.indexOf('fail'));
  await run(page, 'fail');
  await cell.locator('.jp-InputPrompt').click({ button: 'right' });
  await page.locator('.lm-Menu').getByText('Show Variables Defined').click();
  await expect(panel(page).getByRole('searchbox')).toHaveValue('[4]');
  await expect(row(page, 'answer')).toContainText('43');
  await expect(row(page, 'words')).toHaveCount(0);

  await panel(page).getByRole('searchbox').fill('[2]');
  await expect(row(page, 'words')).toBeVisible();
});
