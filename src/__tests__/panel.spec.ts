import { Widget } from '@lumino/widgets';

import { CurrentKernel } from '../jupyterlab';
import { VariablesModel } from '../model';
import { VariablesPanel, arrange, formatSize } from '../panel';
import { parseVariable } from '../protocol';
import type { IVariable } from '../protocol';
import { FakeComm, answer, opened, shell } from './helpers';

function setup() {
  const model = new VariablesModel();
  const comm = new FakeComm();
  const panel = new VariablesPanel(model, new CurrentKernel(shell()));
  Widget.attach(panel, document.body);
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
      'input[type=checkbox]'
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
