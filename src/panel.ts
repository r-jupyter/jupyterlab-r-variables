import { inspectorIcon, refreshIcon } from '@jupyterlab/ui-components';
import type { Message } from '@lumino/messaging';
import { Signal } from '@lumino/signaling';
import { Widget } from '@lumino/widgets';

import { DetailsPane } from './details';
import { element } from './dom';
import { GROUPS, kindGroup, kindIcon } from './kinds';
import type { CurrentKernel } from './jupyterlab';
import { MAX_COUNT } from './model';
import type { IKernelVariables, INode, VariablesModel } from './model';
import { pathId } from './protocol';
import type { IVariable, Path } from './protocol';

/** How the variables of the scope are sorted: null is the kernel's order. */
export interface ISort {
  by: 'name' | 'type' | 'size';
  descending: boolean;
}

/** The columns, those with a `sort` being sorted by a click. */
const COLUMNS: { name: string; label: string; sort: ISort['by'] | null }[] = [
  { name: 'name', label: 'Name', sort: 'name' },
  { name: 'value', label: 'Value', sort: null },
  { name: 'type', label: 'Type', sort: 'type' },
  { name: 'size', label: 'Size', sort: 'size' }
];

/** The number of the cell that a filter such as [3] is about, or null. */
export function cellFilter(filter: string): number | null {
  const match = /^\s*\[(\d+)\]\s*$/.exec(filter);
  return match && Number(match[1]);
}

/** How many columns show in the narrowest panel. A cell that spans hidden ones
 * would make them take space. */
const ALWAYS = 2;

/** A size for people, such as 1.2 kB. */
export function formatSize(variable: IVariable): string {
  if (variable.size === null) {
    return '';
  }
  const units = ['B', 'kB', 'MB', 'GB', 'TB'];
  let size = variable.size;
  let unit = 0;
  while (size >= 999.5 && unit < units.length - 1) {
    size /= 1000;
    unit += 1;
  }
  const digits = unit > 0 && size < 9.95 ? 1 : 0;
  const minimum = variable.sizeIsMinimum ? '≥ ' : '';
  return `${minimum}${size.toFixed(digits)} ${units[unit]}`;
}

/** The variables whose name or type has the text, sorted. */
export function arrange(
  variables: IVariable[],
  filter: string,
  sort: ISort | null
): IVariable[] {
  const text = filter.trim().toLowerCase();
  const out = variables.filter(
    ({ name, type }) =>
      name.toLowerCase().includes(text) || type.toLowerCase().includes(text)
  );
  if (sort) {
    const { by, descending } = sort;
    out.sort((a, b) => {
      const order =
        by === 'size'
          ? (a.size ?? -1) - (b.size ?? -1)
          : a[by].localeCompare(b[by]);
      return descending ? -order : order;
    });
  }
  return out;
}

/**
 * The variables of the current widget's kernel, as a tree. It asks the kernel
 * only while it is visible, and for what it shows. The kernel sends updates
 * while code runs, until the panel hides or shows another kernel.
 */
export class VariablesPanel extends Widget {
  constructor(
    private readonly _model: VariablesModel,
    private readonly _current: CurrentKernel
  ) {
    super();
    this.addClass('jp-r-VariablesPanel');

    const header = element('div', 'jp-r-VariablesPanel-header');
    header.appendChild(element('h2', 'jp-r-VariablesPanel-title', 'Variables'));
    this._scope = element('select', 'jp-r-VariablesPanel-scope');
    this._scope.setAttribute('aria-label', 'Where the variables are');
    this._scope.addEventListener('change', () =>
      this._withKernel(id => _model.setScope(id, this._scope.value))
    );
    this._refresh = element(
      'button',
      'jp-Button jp-mod-minimal jp-r-VariablesPanel-refresh'
    );
    this._refresh.type = 'button';
    this._refresh.title = 'Refresh the variables';
    this._refresh.setAttribute('aria-label', this._refresh.title);
    refreshIcon.element({ container: this._refresh });
    this._refresh.addEventListener('click', () =>
      this._withKernel(id => _model.reload(id, this._cells))
    );
    this._preview = element(
      'button',
      'jp-Button jp-mod-minimal jp-r-VariablesPanel-preview'
    );
    this._preview.type = 'button';
    this._preview.title = 'Preview the selected variable';
    this._preview.setAttribute('aria-label', this._preview.title);
    inspectorIcon.element({ container: this._preview });
    this._preview.addEventListener('click', () =>
      this._setPreviewing(!this._previewing)
    );
    header.append(this._scope, this._preview, this._refresh);

    this._tools = element('div', 'jp-r-VariablesPanel-tools');
    this._filter = element('input', 'jp-mod-styled jp-r-VariablesPanel-filter');
    this._filter.type = 'search';
    this._filter.placeholder = 'Filter';
    this._filter.title =
      'Filter by name or type, or by the cell that defines them, such as [3]';
    this._filter.setAttribute('aria-label', this._filter.title);
    this._filter.addEventListener('input', () => {
      this.render();
      this._searchAll();
    });
    const label = element('label', 'jp-r-VariablesPanel-hiddenLabel');
    label.title =
      'Also show hidden variables, such as those starting with a dot';
    this._hidden = element('input', 'jp-r-VariablesPanel-hidden');
    this._hidden.type = 'checkbox';
    this._hidden.addEventListener('change', () =>
      this._withKernel(id => _model.setHidden(id, this._hidden.checked))
    );
    label.append(this._hidden, 'Hidden');
    const groupLabel = element('label', 'jp-r-VariablesPanel-hiddenLabel');
    groupLabel.title = 'Show data, values and functions apart';
    this._grouped = element('input', 'jp-r-VariablesPanel-grouped');
    this._grouped.type = 'checkbox';
    this._grouped.checked = true;
    this._grouped.addEventListener('change', () => this.render());
    groupLabel.append(this._grouped, 'Group');
    this._tools.append(this._filter, groupLabel, label);

    this._body = element('div', 'jp-r-VariablesPanel-body');
    this._body.addEventListener('keydown', event => this._onKeydown(event));
    this._details = new DetailsPane(
      () => this._setPreviewing(false),
      cellId =>
        _current
          .cells()
          .find(({ id }) => id === cellId)
          ?.show()
    );
    this.node.append(header, this._tools, this._body, this._details.node);

    this._shown = _current.id;
    _model.changed.connect(this._onModelChanged, this);
    _current.changed.connect(this._onCurrentChanged, this);
    this.render();
  }

  dispose(): void {
    Signal.clearData(this);
    super.dispose();
  }

  protected onAfterShow(msg: Message): void {
    super.onAfterShow(msg);
    this.render();
    this._ask();
  }

  protected onAfterHide(msg: Message): void {
    super.onAfterHide(msg);
    this._model.unwatch(this._current.id);
  }

  private _onCurrentChanged(): void {
    if (this._shown !== this._current.id) {
      this._model.unwatch(this._shown);
      this._shown = this._current.id;
    }
    this.render();
    this._ask();
  }

  private _onModelChanged(_: VariablesModel, kernelId: string): void {
    if (kernelId === this._current.id) {
      this.render();
      this._searchAll();
      this._ask();
    }
  }

  /** Asks the current kernel for its variables if they are stale. */
  private _ask(): void {
    if (this.isVisible) {
      this._model.refresh(this._current.id, this._cells);
    }
  }

  private _withKernel(change: (kernelId: string) => void): void {
    if (this._current.id !== null) {
      change(this._current.id);
    }
  }

  /** Renders the current kernel's variables again. */
  render(): void {
    const variables = this._model.get(this._current.id);
    for (const node of [
      this._scope,
      this._preview,
      this._refresh,
      this._tools
    ]) {
      node.hidden = variables === null;
    }
    this._preview.setAttribute('aria-pressed', String(this._previewing));
    this._renderDetails(variables);
    if (variables === null) {
      this._body.replaceChildren(
        this._message(
          'No variables to show for this kernel. In an R notebook, ' +
            'jupyter.variables shares them once it is loaded, by ' +
            'library(jupyter.variables).'
        )
      );
      return;
    }
    this.node.setAttribute('aria-busy', String(variables.pending));
    this._renderScopes(variables);
    this._hidden.checked = variables.hidden;

    const content: HTMLElement[] = [];
    if (variables.error) {
      const error = this._message(variables.error);
      error.classList.add('jp-mod-error');
      content.push(error);
    }
    const root = variables.node([variables.scope]);
    if (root) {
      const count = cellFilter(this._filter.value);
      const shown =
        count === null
          ? arrange(root.variables, this._filter.value, this._sort)
          : arrange(this._definedIn(count, variables, root), '', this._sort);
      if (shown.length > 0) {
        content.push(this._table(variables, root, shown));
      } else {
        const missing = root.total - root.variables.length;
        content.push(
          this._message(
            root.total === 0
              ? 'No variables.'
              : count !== null
                ? this._noneIn(count, variables)
                : missing > 0
                  ? `No variable matches among the first ${root.variables.length}.`
                  : 'No variable matches.'
          )
        );
      }
    } else if (variables.pending) {
      content.push(this._message('Waiting for the kernel…'));
    }

    // The rows are new: the focus goes to the same variable, or where it was.
    const focused = this._body.contains(document.activeElement)
      ? (document.activeElement as HTMLElement).dataset.id
      : undefined;
    const { scrollTop } = this._body;
    this._body.replaceChildren(...content);
    this._body.scrollTop = scrollTop;
    const rows = this._rows();
    const active =
      rows.find(row => row.dataset.id === (focused ?? this._active)) ?? rows[0];
    if (active) {
      active.tabIndex = 0;
      if (focused !== undefined) {
        active.focus({ preventScroll: true });
      }
    }
  }

  /** The variables that the cells with an execution count define. */
  private _definedIn(
    count: number,
    variables: IKernelVariables,
    root: INode
  ): IVariable[] {
    const ids = this._current
      .cells()
      .filter(({ executionCount }) => executionCount === count)
      .map(({ id }) => id);
    return root.variables.filter(({ key }) =>
      variables
        .cells([variables.scope, key])
        .defines.some(id => ids.includes(id))
    );
  }

  private _noneIn(count: number, variables: IKernelVariables): string {
    const known = this._current
      .cells()
      .some(({ executionCount }) => executionCount === count);
    return !known
      ? `No cell of this notebook is [${count}].`
      : variables.pending
        ? 'Waiting for the kernel…'
        : `No variable here is defined in [${count}].`;
  }

  /** Shows the variables that a cell defines. */
  showCell(executionCount: number): void {
    this._filter.value = `[${executionCount}]`;
    this.render();
    this._searchAll();
  }

  private _renderDetails(variables: IKernelVariables | null): void {
    const path = this._previewing ? variables?.selected : null;
    const variable = path && this._variable(path);
    if (!variables || !path || !variable) {
      this._details.render(null);
      return;
    }
    const cells = this._current.cells();
    const { defines, uses } = variables.cells(path);
    this._details.render({
      id: pathId(path),
      variable,
      preview: variables.preview,
      defines: cells.filter(({ id }) => defines.includes(id)),
      uses: cells.filter(({ id }) => uses.includes(id))
    });
  }

  private _renderScopes(variables: IKernelVariables): void {
    this._scope.hidden = variables.scopes.length < 2;
    this._scope.replaceChildren(
      ...variables.scopes.map(({ id, name }) => {
        const option = element('option', '', name);
        option.value = id;
        option.selected = id === variables.scope;
        return option;
      })
    );
  }

  private _message(text: string): HTMLParagraphElement {
    return element('p', 'jp-r-VariablesPanel-message', text);
  }

  private _table(
    variables: IKernelVariables,
    root: INode,
    shown: IVariable[]
  ): HTMLTableElement {
    const table = element('table', 'jp-r-VariablesTable');
    table.setAttribute('role', 'treegrid');
    table.setAttribute('aria-label', 'Variables');
    const head = element('tr', '');
    for (const { name, label, sort } of COLUMNS) {
      const cell = element('th', `jp-r-VariablesTable-${name}`);
      cell.scope = 'col';
      if (sort) {
        const button = element('button', 'jp-r-VariablesTable-sort', label);
        button.type = 'button';
        button.title = `Sort by ${label.toLowerCase()}`;
        button.addEventListener('click', () => this._sortBy(sort));
        if (this._sort?.by === sort) {
          const { descending } = this._sort;
          button.append(descending ? ' ▾' : ' ▴');
          cell.ariaSort = descending ? 'descending' : 'ascending';
        }
        cell.appendChild(button);
      } else {
        cell.textContent = label;
      }
      head.appendChild(cell);
    }
    table.createTHead().appendChild(head);

    const body = table.createTBody();
    const path = [variables.scope];
    const groups = GROUPS.map(name => ({
      name,
      members: shown.filter(({ kind }) => kindGroup(kind) === name)
    })).filter(({ members }) => members.length > 0);
    if (this._grouped.checked && groups.length > 1) {
      for (const { name, members } of groups) {
        const row = element('tr', 'jp-r-VariablesTable-group');
        const cell = element('th', '', name);
        cell.colSpan = ALWAYS;
        cell.scope = 'rowgroup';
        row.appendChild(cell);
        body.appendChild(row);
        this._addVariables(body, variables, path, members);
      }
    } else {
      this._addVariables(body, variables, path, shown);
    }
    this._addMore(body, path, root);
    return table;
  }

  /** The rows of variables of a node, and of what is expanded in them. */
  private _addVariables(
    body: HTMLElement,
    variables: IKernelVariables,
    parent: Path,
    shown: IVariable[]
  ): void {
    const selected = variables.selected && pathId(variables.selected);
    for (const variable of shown) {
      const path = [...parent, variable.key];
      const expanded = variable.hasChildren && variables.isExpanded(path);
      const row = this._row(variable, path, expanded);
      if (this._previewing && row.dataset.id === selected) {
        row.classList.add('jp-mod-selected');
        row.setAttribute('aria-selected', 'true');
      }
      const since = variables.changedSince(path);
      if (since !== null) {
        // Rows are made again: the highlight goes on from where it was.
        row.classList.add('jp-mod-changed');
        row.style.setProperty('--jp-r-variable-changed', `-${since}ms`);
        // Or it would start again when the row hides, then shows.
        row.addEventListener('animationend', () =>
          row.classList.remove('jp-mod-changed')
        );
      }
      body.appendChild(row);
      const children = expanded ? variables.node(path) : undefined;
      if (children) {
        this._addVariables(body, variables, path, children.variables);
        this._addMore(body, path, children);
      }
    }
  }

  private _addMore(body: HTMLElement, parent: Path, node: INode): void {
    const missing = node.total - node.variables.length;
    if (missing > 0) {
      body.appendChild(this._more(parent, node.variables.length, missing));
    }
  }

  private _row(
    variable: IVariable,
    path: Path,
    expanded: boolean
  ): HTMLTableRowElement {
    const row = element('tr', 'jp-r-Variable');
    const level = path.length - 1;
    row.dataset.id = pathId(path);
    row.dataset.kind = variable.kind;
    row.tabIndex = -1;
    row.setAttribute('aria-level', String(level));
    row.addEventListener('focus', () => this._activate(row));
    // Not on focus: rows are made again then, before the click that follows.
    row.addEventListener('click', () => this._select(path));

    const name = element('td', 'jp-r-VariablesTable-name');
    name.style.setProperty('--jp-r-variable-level', String(level - 1));
    const twisty = element('span', 'jp-r-Variable-twisty');
    twisty.setAttribute('aria-hidden', 'true');
    if (variable.hasChildren) {
      row.setAttribute('aria-expanded', String(expanded));
      twisty.textContent = expanded ? '▾' : '▸';
      name.addEventListener('click', () => this._toggle(path, !expanded));
    }
    const icon = element('span', 'jp-r-Variable-icon');
    icon.setAttribute('aria-hidden', 'true');
    kindIcon(variable.kind).element({ container: icon });
    name.append(
      twisty,
      icon,
      element('span', 'jp-r-Variable-label', variable.name)
    );
    name.title = `${variable.name}: ${variable.type}`;

    const text = variable.truncated ? `${variable.value}…` : variable.value;
    const value = element('td', 'jp-r-VariablesTable-value', text);
    value.title = text;
    const type = element('td', 'jp-r-VariablesTable-type', variable.type);
    type.title = variable.type;
    const size = element(
      'td',
      'jp-r-VariablesTable-size',
      formatSize(variable)
    );
    if (variable.size !== null) {
      size.title =
        `${variable.sizeIsMinimum ? 'At least ' : ''}` +
        `${variable.size.toLocaleString('en-US')} bytes`;
    }
    row.append(name, value, type, size);
    return row;
  }

  /** The row after a node's variables, when there are more. */
  private _more(
    path: Path,
    count: number,
    missing: number
  ): HTMLTableRowElement {
    const row = element('tr', 'jp-r-VariablesTable-more');
    const cell = row.insertCell();
    cell.colSpan = ALWAYS;
    cell.style.setProperty('--jp-r-variable-level', String(path.length - 1));
    const text = `${missing.toLocaleString('en-US')} more`;
    if (count < MAX_COUNT) {
      const button = element(
        'button',
        'jp-Button jp-mod-minimal jp-r-VariablesTable-showMore',
        `Show more (${text})`
      );
      button.type = 'button';
      button.addEventListener('click', () =>
        this._withKernel(id => this._model.more(id, path))
      );
      cell.appendChild(button);
    } else {
      cell.textContent = `${text}, not shown`;
    }
    return row;
  }

  /** The filter looks at what the kernel listed: that should be all it can. */
  private _searchAll(): void {
    const id = this._current.id;
    const variables = this._model.get(id);
    if (id !== null && variables) {
      this._model.setLinking(id, cellFilter(this._filter.value) !== null);
      if (this._filter.value.trim() !== '') {
        this._model.most(id, [variables.scope]);
      }
    }
  }

  /** The variable whose row has a node of the page, if it is in this panel. */
  variableAt(node: HTMLElement): IVariable | null {
    const row = node.closest<HTMLElement>('.jp-r-Variable');
    return row?.dataset.id && this.node.contains(row)
      ? this._variable(JSON.parse(row.dataset.id))
      : null;
  }

  private _variable(path: Path): IVariable | null {
    const node = this._model.get(this._current.id)?.node(path.slice(0, -1));
    const key = path[path.length - 1];
    return node?.variables.find(variable => variable.key === key) ?? null;
  }

  private _select(path: Path): void {
    this._active = pathId(path);
    if (this._previewing) {
      this._withKernel(id => this._model.select(id, path));
    }
  }

  /** Without a preview, nothing is selected, and the kernel isn't asked. */
  private _setPreviewing(previewing: boolean): void {
    this._previewing = previewing;
    const active = this._rows().find(({ dataset }) => {
      return dataset.id === this._active;
    });
    this._withKernel(id =>
      this._model.select(
        id,
        previewing && active ? JSON.parse(active.dataset.id!) : null
      )
    );
    this.render();
  }

  private _sortBy(by: ISort['by']): void {
    // Sizes start with the largest. A third click is the kernel's order.
    const first = by === 'size';
    if (this._sort?.by !== by) {
      this._sort = { by, descending: first };
    } else if (this._sort.descending === first) {
      this._sort = { by, descending: !first };
    } else {
      this._sort = null;
    }
    this.render();
  }

  private _toggle(path: Path, expand: boolean): void {
    this._active = pathId(path);
    this._withKernel(id =>
      expand ? this._model.expand(id, path) : this._model.collapse(id, path)
    );
  }

  private _rows(): HTMLElement[] {
    return Array.from(
      this._body.querySelectorAll<HTMLElement>('.jp-r-Variable')
    );
  }

  /** Makes a row the one that Tab reaches. */
  private _activate(row: HTMLElement): void {
    for (const other of this._rows()) {
      other.tabIndex = other === row ? 0 : -1;
    }
    this._active = row.dataset.id;
  }

  /** The keys of a tree: up and down move, right and left open and close. */
  private _onKeydown(event: KeyboardEvent): void {
    const row = event.target as HTMLElement;
    const rows = this._rows();
    const index = rows.indexOf(row);
    if (index < 0 || event.altKey || event.ctrlKey || event.metaKey) {
      return;
    }
    const path = JSON.parse(row.dataset.id ?? '[]') as string[];
    const expanded = row.getAttribute('aria-expanded');
    let next: HTMLElement | undefined;
    switch (event.key) {
      case 'ArrowDown':
        next = rows[index + 1];
        break;
      case 'ArrowUp':
        next = rows[index - 1];
        break;
      case 'Home':
        next = rows[0];
        break;
      case 'End':
        next = rows[rows.length - 1];
        break;
      case 'ArrowRight':
        if (expanded === 'false') {
          this._toggle(path, true);
        } else if (expanded === 'true') {
          next = rows[index + 1];
        }
        break;
      case 'ArrowLeft':
        if (expanded === 'true') {
          this._toggle(path, false);
        } else {
          const parent = pathId(path.slice(0, -1));
          next = rows.find(other => other.dataset.id === parent);
        }
        break;
      case ' ':
        this._select(path);
        break;
      case 'Enter':
        this._select(path);
        if (expanded !== null) {
          this._toggle(path, expanded === 'false');
        }
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
    if (next) {
      next.focus();
      this._select(JSON.parse(next.dataset.id!));
    }
  }

  private readonly _scope: HTMLSelectElement;
  private readonly _refresh: HTMLButtonElement;
  /** The kernel shown, to tell when it is another one. */
  private _shown: string | null;
  private readonly _tools: HTMLElement;
  private readonly _filter: HTMLInputElement;
  private readonly _hidden: HTMLInputElement;
  private readonly _grouped: HTMLInputElement;
  private readonly _body: HTMLElement;
  private readonly _preview: HTMLButtonElement;
  private readonly _details: DetailsPane;
  private _previewing = true;
  /** The code cells of the current notebook, for the model to ask about. */
  private readonly _cells = () =>
    this._current.cells().map(({ id, text }) => ({ id, text }));
  private _sort: ISort | null = null;
  /** The id of the row that Tab reaches. */
  private _active: string | undefined;
}
