import { Widget } from '@lumino/widgets';

import { CurrentKernel } from '../jupyterlab';
import { VariablesModel } from '../model';
import { VariablesPanel, arrange, cellFilter, formatSize } from '../panel';
import { parseVariable } from '../protocol';
import type { IVariable } from '../protocol';
import { FakeComm, answer, notebookOf, opened, shell } from './helpers';

/** A panel, whose variables are in the order of the kernel unless grouped. */
function setup(grouped = false) {
  const model = new VariablesModel();
  const comm = new FakeComm();
  const panel = new VariablesPanel(model, new CurrentKernel(shell()));
  Widget.attach(panel, document.body);
  if (!grouped) {
    panel.node
      .querySelector<HTMLElement>('.jp-r-VariablesPanel-grouped')!
      .click();
  }
  model.open('k1', 'c1', comm, opened());
  return { model, comm, panel, node: panel.node };
}

const names = (node: HTMLElement) =>
  Array.from(node.querySelectorAll('.jp-r-Variable-label')).map(
    x => x.textContent
  );

function row(node: HTMLElement, name: string): HTMLElement {
  const found = Array.from(
    node.querySelectorAll<HTMLElement>('.jp-r-Variable')
  ).find(x => x.querySelector('.jp-r-Variable-label')?.textContent === name);
  if (!found) {
    throw new Error(`no ${name}`);
  }
  return found;
}

const press = (key: string) =>
  document.activeElement?.dispatchEvent(
    new KeyboardEvent('keydown', { key, bubbles: true })
  );

const variable = (fields: Record<string, unknown>): IVariable =>
  parseVariable({ key: 'x', ...fields })!;

afterEach(() => {
  document.body.replaceChildren();
});

describe('VariablesPanel', () => {
  it('says when the kernel shares nothing', () => {
    const panel = new VariablesPanel(
      new VariablesModel(),
      new CurrentKernel(shell())
    );
    expect(panel.node.textContent).toContain('No variables to show');
  });

  it('asks while it is visible only', () => {
    const { model, comm, panel } = setup();
    expect(comm.requests).toHaveLength(1);
    answer(model, comm);
    panel.hide();
    model.touch('k1');
    model.touch('k1');
    expect(comm.requests).toHaveLength(1);
    panel.show();
    expect(comm.requests).toHaveLength(2);
  });

  it('gets updates while it is visible only', () => {
    const { model, comm, panel, node } = setup();
    answer(model, comm);
    const { watch } = comm.last;
    model.updated('k1', 'c1', watch, [
      {
        path: ['global'],
        content: { total: 1, start: 0, variables: [variable({ key: 'new' })] }
      }
    ]);
    expect(names(node)).toEqual(['new']);
    expect(comm.requests).toHaveLength(1);
    panel.hide();
    expect(comm.unwatched).toEqual([watch]);
    panel.show();
    expect(comm.requests).toHaveLength(2);
  });

  it('shows the variables', () => {
    const { model, comm, node } = setup();
    expect(node.textContent).toContain('Waiting for the kernel');
    answer(model, comm);
    expect(names(node)).toEqual(['cars', 'f', 'later', 'model', 'words']);
    const cars = row(node, 'cars');
    expect(cars.textContent).toContain('data.frame [6 × 3]');
    expect(cars.getAttribute('aria-expanded')).toBe('false');
    expect(row(node, 'f').textContent).toContain('function(x, y = 2)');
    expect(row(node, 'f').hasAttribute('aria-expanded')).toBe(false);
    expect(row(node, 'later').dataset.kind).toBe('promise');
    expect(row(node, 'words').textContent).toContain('≥ 1.6 MB');
  });

  it('expands and collapses a variable', () => {
    const { model, comm, node } = setup();
    answer(model, comm);
    row(node, 'model').querySelector('td')!.click();
    expect(comm.paths).toEqual(['global', 'global/model']);
    answer(model, comm);
    expect(names(node)).toEqual([
      'cars',
      'f',
      'later',
      'model',
      'name',
      'coef',
      'words'
    ]);
    expect(row(node, 'coef').getAttribute('aria-level')).toBe('2');
    row(node, 'model').querySelector('td')!.click();
    expect(names(node)).not.toContain('coef');
  });

  it('is browsed with the keyboard', () => {
    const { model, comm, node } = setup();
    answer(model, comm);
    row(node, 'later').focus();
    press('ArrowDown');
    expect(document.activeElement).toBe(row(node, 'model'));
    press('ArrowRight');
    answer(model, comm);
    // The focus survives new rows.
    expect(document.activeElement).toBe(row(node, 'model'));
    press('ArrowRight');
    expect(document.activeElement).toBe(row(node, 'name'));
    press('ArrowLeft');
    expect(document.activeElement).toBe(row(node, 'model'));
    press('ArrowLeft');
    expect(names(node)).not.toContain('coef');
    press('End');
    expect(document.activeElement).toBe(row(node, 'words'));
    expect(node.querySelectorAll('.jp-r-Variable[tabindex="0"]')).toHaveLength(
      1
    );
  });

  it('filters and sorts', () => {
    const { model, comm, node } = setup();
    answer(model, comm);
    const header = (name: string) =>
      node.querySelector<HTMLElement>(`.jp-r-VariablesTable-${name} button`)!;
    header('size').click();
    expect(names(node)[0]).toBe('words');
    header('size').click();
    expect(names(node)[0]).toBe('later');
    header('size').click();
    expect(names(node)[0]).toBe('cars');

    const filter = node.querySelector<HTMLInputElement>('input[type=search]')!;
    filter.value = 'DATA.frame';
    filter.dispatchEvent(new Event('input'));
    expect(names(node)).toEqual(['cars']);
    filter.value = 'zzz';
    filter.dispatchEvent(new Event('input'));
    expect(node.textContent).toContain('No variable matches');
  });

  it('asks for hidden variables', () => {
    const { model, comm, node } = setup();
    answer(model, comm);
    const hidden = node.querySelector<HTMLInputElement>(
      '.jp-r-VariablesPanel-hidden'
    )!;
    hidden.checked = true;
    hidden.dispatchEvent(new Event('change'));
    expect(comm.last.hidden).toBe(true);
  });

  it('offers more of a large node', () => {
    const { model, comm, node } = setup();
    const content = { total: 500, start: 0, variables: [variable({})] };
    const path = ['global'];
    model.answered('k1', 'c1', comm.last.request, [{ path, content }]);
    const more = node.querySelector<HTMLElement>(
      '.jp-r-VariablesTable-showMore'
    )!;
    expect(more.textContent).toBe('Show more (499 more)');
    more.click();
    expect(comm.last.nodes[0].count).toBe(400);
  });

  it('chooses a scope when there are several', () => {
    const { model, comm, node } = setup();
    answer(model, comm);
    const select = node.querySelector('select')!;
    expect(select.hidden).toBe(true);
    model.scopes('k1', 'c1', [
      { id: 'f1', name: 'f()', kind: 'frame' },
      ...opened().scopes
    ]);
    expect(select.hidden).toBe(false);
    expect(select.value).toBe('f1');
    expect(comm.paths).toEqual(['f1']);
    select.value = 'global';
    select.dispatchEvent(new Event('change'));
    expect(model.get('k1')?.scope).toBe('global');
  });

  it('shows text as text', () => {
    const { model, comm, node } = setup();
    const content = {
      total: 1,
      start: 0,
      variables: [variable({ name: '<b>x</b>', value: '<img src=x>' })]
    };
    const path = ['global'];
    model.answered('k1', 'c1', comm.last.request, [{ path, content }]);
    expect(names(node)).toEqual(['<b>x</b>']);
    expect(node.querySelector('tbody img, tbody b')).toBeNull();
  });
});

describe('what the rows look like', () => {
  const send = (
    model: VariablesModel,
    comm: FakeComm,
    variables: Record<string, unknown>[],
    total = variables.length
  ) =>
    model.answered('k1', 'c1', comm.last.request, [
      {
        path: ['global'],
        content: { total, start: 0, variables: variables.map(variable) }
      }
    ]);
  const again = (
    model: VariablesModel,
    comm: FakeComm,
    variables: Record<string, unknown>[]
  ) => {
    model.touch('k1');
    send(model, comm, variables);
  };
  const changed = (node: HTMLElement) =>
    Array.from(
      node.querySelectorAll('.jp-mod-changed .jp-r-Variable-label')
    ).map(x => x.textContent);
  const headers = (node: HTMLElement) =>
    Array.from(node.querySelectorAll('.jp-r-VariablesTable-group')).map(
      x => x.textContent
    );

  it('groups data, values and functions', () => {
    const { model, comm, node } = setup(true);
    send(model, comm, [
      { key: 'f', kind: 'function' },
      { key: 'n', kind: 'number' },
      { key: 't', kind: 'table' },
      { key: 'w', kind: 'from the future' }
    ]);
    expect(headers(node)).toEqual(['Data', 'Values', 'Functions']);
    expect(names(node)).toEqual(['t', 'n', 'w', 'f']);
    expect(node.querySelectorAll('.jp-r-Variable-icon svg')).toHaveLength(4);

    node.querySelector<HTMLElement>('.jp-r-VariablesPanel-grouped')!.click();
    expect(headers(node)).toEqual([]);
    expect(names(node)).toEqual(['f', 'n', 't', 'w']);
  });

  it('has no header for a single group', () => {
    const { model, comm, node } = setup(true);
    send(model, comm, [{ key: 'n', kind: 'number' }]);
    expect(headers(node)).toEqual([]);
  });

  it('highlights what is new or changed, for a while', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
    const { model, comm, panel, node } = setup();
    send(model, comm, [
      { key: 'a', value: '1' },
      { key: 'b', value: '1' }
    ]);
    expect(changed(node)).toEqual([]);
    const next = [
      { key: 'a', value: '1' },
      { key: 'b', value: '2' },
      { key: 'c', value: '1' }
    ];
    again(model, comm, next);
    expect(changed(node)).toEqual(['b', 'c']);
    now.mockReturnValue(1500);
    panel.render();
    expect(
      row(node, 'b').style.getPropertyValue('--jp-r-variable-changed')
    ).toBe('-500ms');
    row(node, 'b').dispatchEvent(new Event('animationend'));
    expect(changed(node)).toEqual(['c']);
    now.mockReturnValue(4000);
    again(model, comm, next);
    expect(changed(node)).toEqual([]);

    // Those that were hidden aren't new.
    model.setHidden('k1', true);
    send(model, comm, [...next, { key: '.d', value: '1' }]);
    expect(changed(node)).toEqual([]);
    now.mockRestore();
  });

  it('asks for more variables to filter them, once', () => {
    const { model, comm, node } = setup();
    send(model, comm, [{ key: 'a' }], 5000);
    const { length } = comm.requests;
    const filter = node.querySelector<HTMLInputElement>(
      '.jp-r-VariablesPanel-filter'
    )!;
    filter.value = 'zz';
    filter.dispatchEvent(new Event('input'));
    expect(comm.requests).toHaveLength(length + 1);
    expect(comm.last.nodes[0].count).toBe(1000);
    send(model, comm, [{ key: 'a' }], 5000);
    expect(comm.requests).toHaveLength(length + 1);
    expect(node.textContent).toContain('among the first 1.');
  });

  it('finds the variable of a row', () => {
    const { model, comm, panel, node } = setup();
    send(model, comm, [{ key: 'a', value: '1' }]);
    const cell = row(node, 'a').querySelector<HTMLElement>('td')!;
    expect(panel.variableAt(cell)?.value).toBe('1');
    expect(panel.variableAt(node)).toBeNull();
  });
});

describe('formatSize', () => {
  const size = (size: number, more = {}) =>
    formatSize(variable({ size, ...more }));
  it('is short', () => {
    expect(size(56)).toBe('56 B');
    expect(size(999)).toBe('999 B');
    expect(size(1234)).toBe('1.2 kB');
    expect(size(9960)).toBe('10 kB');
    expect(size(999999)).toBe('1.0 MB');
    expect(size(4e9)).toBe('4.0 GB');
    expect(size(8e6, { size_is_minimum: true })).toBe('≥ 8.0 MB');
    expect(formatSize(variable({}))).toBe('');
  });
});

describe('arrange', () => {
  it('leaves the order of the kernel alone', () => {
    const variables = [variable({ name: 'b' }), variable({ name: 'a' })];
    const sorted = arrange(variables, '', { by: 'name', descending: false });
    expect(sorted.map(x => x.name)).toEqual(['a', 'b']);
    expect(variables.map(x => x.name)).toEqual(['b', 'a']);
    expect(arrange(variables, '', null)).toEqual(variables);
  });
});

describe('the preview', () => {
  const CARS = ['global', 'cars'];
  const details = (node: HTMLElement) =>
    node.querySelector<HTMLElement>('.jp-r-VariableDetails')!;
  const table = {
    path: CARS,
    preview: {
      kind: 'table' as const,
      rows: 1000,
      columns: 1,
      content: [
        {
          name: 'mpg',
          type: 'dbl',
          kind: 'number',
          values: ['21', 'NA'],
          missing: [1]
        }
      ],
      rowNames: ['Mazda', 'Fiat']
    }
  };

  it('shows the variable that is clicked', () => {
    const { model, comm, node } = setup();
    answer(model, comm);
    expect(details(node).hidden).toBe(true);
    row(node, 'cars').querySelectorAll('td')[1].click();
    expect(comm.last.preview).toEqual({ path: CARS });
    expect(details(node).hidden).toBe(false);
    expect(details(node).textContent).toContain('Waiting for the kernel');
    answer(model, comm, table);
    expect(row(node, 'cars').getAttribute('aria-selected')).toBe('true');
    const text = Array.from(details(node).querySelectorAll('tbody tr')).map(
      tr => Array.from(tr.children).map(x => x.textContent)
    );
    expect(text).toEqual([
      ['Mazda', '21'],
      ['Fiat', 'NA']
    ]);
    expect(details(node).querySelectorAll('.jp-mod-missing')).toHaveLength(1);
    expect(details(node).textContent).toContain('First 2 of 1,000 rows');
  });

  it('shows text by line, indented', () => {
    const { model, comm, node } = setup();
    answer(model, comm);
    row(node, 'cars').querySelectorAll('td')[1].click();
    const text = (text: string) => ({
      path: CARS,
      preview: { kind: 'text' as const, text, truncated: true }
    });
    answer(model, comm, text('a\n  b'));
    const lines = details(node).querySelectorAll<HTMLElement>('pre div');
    expect(Array.from(lines).map(x => x.textContent)).toEqual(['a', '  b']);
    expect(lines[1].style.getPropertyValue('--jp-r-variable-indent')).toBe(
      '6ch'
    );
    expect(details(node).textContent).toContain('There is more');
    model.updated('k1', 'c1', comm.last.watch, [], text(''));
    expect(details(node).textContent).toContain('Empty.');
  });

  it('follows the keyboard, and says what is not evaluated', () => {
    const { model, comm, node } = setup();
    answer(model, comm);
    row(node, 'f').focus();
    press('ArrowDown');
    expect(comm.last.preview).toEqual({ path: ['global', 'later'] });
    expect(details(node).textContent).toContain('Not evaluated');
  });

  it('closes, and then asks for nothing', () => {
    const { model, comm, node } = setup();
    answer(model, comm);
    row(node, 'cars').querySelectorAll('td')[1].click();
    answer(model, comm, table);
    details(node)
      .querySelector<HTMLElement>('.jp-r-VariableDetails-close')!
      .click();
    expect(details(node).hidden).toBe(true);
    answer(model, comm);
    row(node, 'f').querySelectorAll('td')[1].click();
    expect(details(node).hidden).toBe(true);
    model.reload('k1');
    expect(comm.last.preview).toBeUndefined();
    answer(model, comm);
    node.querySelector<HTMLElement>('.jp-r-VariablesPanel-preview')!.click();
    expect(comm.last.preview).toEqual({ path: ['global', 'f'] });
  });

  it('links to the cells of the notebook', () => {
    const { widget, notebook } = notebookOf(['cars <- 1', 'cars', 'x']);
    const model = new VariablesModel();
    const comm = new FakeComm();
    const panel = new VariablesPanel(model, new CurrentKernel(shell(widget)));
    Widget.attach(panel, document.body);
    model.open('k1', 'c1', comm, opened());
    answer(model, comm);
    row(panel.node, 'cars').querySelectorAll('td')[1].click();
    expect(comm.last.code?.map(({ id }) => id)).toEqual(['0', '1', '2']);
    answer(model, comm, table, [
      { id: '0', defines: ['cars'], uses: [] },
      { id: '1', defines: [], uses: ['cars'] },
      { id: '2', defines: [], uses: ['x'] }
    ]);
    const links = details(panel.node).querySelector(
      '.jp-r-VariableDetails-cells'
    )!;
    expect(links.textContent).toBe('Defined in [1]Used in [ ]');
    links.querySelectorAll('button')[1].click();
    expect(notebook.activeCellIndex).toBe(1);
  });
});

describe('the variables of a cell', () => {
  it('are found by its number', () => {
    expect(cellFilter(' [12] ')).toBe(12);
    expect(cellFilter('[3')).toBeNull();
    expect(cellFilter('x')).toBeNull();

    const { widget } = notebookOf(['cars <- 1', 'f <- 2']);
    const model = new VariablesModel();
    const comm = new FakeComm();
    const panel = new VariablesPanel(model, new CurrentKernel(shell(widget)));
    Widget.attach(panel, document.body);
    model.open('k1', 'c1', comm, opened());
    answer(model, comm);
    expect(comm.last.code).toBeUndefined();
    panel.showCell(1);
    expect(comm.last.code).toHaveLength(2);
    expect(panel.node.textContent).toContain('Waiting for the kernel');
    answer(model, comm, null, [
      { id: '0', defines: ['cars', 'gone'], uses: [] },
      { id: '1', defines: ['f'], uses: [] }
    ]);
    expect(names(panel.node)).toEqual(['cars']);
    panel.showCell(9);
    expect(panel.node.textContent).toContain('No cell of this notebook is [9]');
  });
});
