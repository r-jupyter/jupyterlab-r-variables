import { closeIcon } from '@jupyterlab/ui-components';

import { element } from './dom';
import type { ICell } from './jupyterlab';
import type { IVariable, Preview } from './protocol';

/** What the kernel doesn't evaluate has no preview. */
const UNEVALUATED = ['promise', 'active', 'missing', 'dots'];

/** How much the keys resize the pane, and the least it leaves, in pixels. */
const STEP = 24;
const LEAST = 72;

/** What the pane shows. */
export interface IDetails {
  /** Identifies the variable. */
  id: string;
  variable: IVariable;
  /** Null until the kernel gives it. */
  preview: Preview | null;
  defines: ICell[];
  uses: ICell[];
}

function number(value: number): string {
  return value.toLocaleString('en-US');
}

/** As "First 50 of 1,000 rows", or '' for a table that is there whole. */
export function extent(preview: Extract<Preview, { kind: 'table' }>): string {
  const rows = preview.content[0]?.values.length ?? preview.rows;
  const columns = preview.content.length;
  const parts = [];
  if (rows < preview.rows) {
    parts.push(`${number(rows)} of ${number(preview.rows)} rows`);
  }
  if (columns < preview.columns) {
    parts.push(`${number(columns)} of ${number(preview.columns)} columns`);
  }
  return parts.length > 0 ? `First ${parts.join(', ')}` : '';
}

/**
 * The pane under the variables: a preview of the selected one, and links to the
 * cells that define and use it.
 */
export class DetailsPane {
  /** `_show` goes to a cell, by its id. */
  constructor(
    onClose: () => void,
    private readonly _show: (cellId: string) => void
  ) {
    this.node = element('section', 'jp-r-VariableDetails');
    this.node.setAttribute('aria-label', 'Selected variable');
    this.node.hidden = true;

    const handle = element('div', 'jp-r-VariableDetails-handle');
    handle.tabIndex = 0;
    handle.setAttribute('role', 'separator');
    handle.setAttribute('aria-orientation', 'horizontal');
    handle.setAttribute('aria-label', 'Resize the preview');
    handle.addEventListener('pointerdown', event => {
      event.preventDefault();
      handle.setPointerCapture(event.pointerId);
    });
    handle.addEventListener('pointermove', event => {
      if (handle.hasPointerCapture(event.pointerId)) {
        this._resize(this.node.getBoundingClientRect().bottom - event.clientY);
      }
    });
    handle.addEventListener('keydown', event => {
      const steps = { ArrowUp: STEP, ArrowDown: -STEP }[event.key];
      if (steps !== undefined) {
        event.preventDefault();
        this._resize(this.node.getBoundingClientRect().height + steps);
      }
    });

    const header = element('div', 'jp-r-VariableDetails-header');
    this._name = element('span', 'jp-r-VariableDetails-name');
    this._type = element('span', 'jp-r-VariableDetails-type');
    const close = element(
      'button',
      'jp-Button jp-mod-minimal jp-r-VariableDetails-close'
    );
    close.type = 'button';
    close.title = 'Close the preview';
    close.setAttribute('aria-label', close.title);
    closeIcon.element({ container: close });
    close.addEventListener('click', onClose);
    header.append(this._name, this._type, close);

    this._cells = element('div', 'jp-r-VariableDetails-cells');
    this._content = element('div', 'jp-r-VariableDetails-content');
    this._content.tabIndex = 0;
    this._content.setAttribute('role', 'region');
    this._content.setAttribute('aria-label', 'Preview');
    this.node.append(handle, header, this._cells, this._content);
  }

  /** Shows a variable, or hides the pane. */
  render(details: IDetails | null): void {
    this.node.hidden = details === null;
    // The same content stays, with its scrolling and its focus.
    const shown = JSON.stringify(details);
    if (details === null || shown === this._shown) {
      return;
    }
    this._shown = shown;
    const { id, variable, preview } = details;
    this._name.textContent = this._name.title = variable.name;
    this._type.textContent = this._type.title = variable.type;

    this._cells.replaceChildren(
      ...this._links('Defined in', details.defines),
      ...this._links('Used in', details.uses)
    );

    const { scrollTop, scrollLeft } = this._content;
    this._content.replaceChildren(
      ...(UNEVALUATED.includes(variable.kind)
        ? [this._message('Not evaluated: there is nothing to preview.')]
        : preview === null
          ? [this._message('Waiting for the kernel…')]
          : this._preview(preview))
    );
    if (id === this._id) {
      this._content.scrollTo?.(scrollLeft, scrollTop);
    } else {
      this._content.scrollTo?.(0, 0);
    }
    this._id = id;
  }

  private _links(label: string, cells: ICell[]): HTMLElement[] {
    if (cells.length === 0) {
      return [];
    }
    const group = element('span', 'jp-r-VariableDetails-links', label);
    for (const { id, executionCount, text } of cells) {
      const link = element(
        'button',
        'jp-r-VariableDetails-link',
        `[${executionCount ?? ' '}]`
      );
      link.type = 'button';
      link.title = text.trim().split('\n').slice(0, 5).join('\n');
      link.setAttribute(
        'aria-label',
        executionCount === null
          ? 'Go to a cell that has not run'
          : `Go to cell ${executionCount}`
      );
      link.addEventListener('click', () => this._show(id));
      group.append(' ', link);
    }
    return [group];
  }

  private _preview(preview: Preview): HTMLElement[] {
    if (preview.kind === 'none') {
      return [this._message(preview.message)];
    }
    if (preview.kind === 'text') {
      if (preview.text === '') {
        return [this._message('Empty.')];
      }
      const text = element('pre', 'jp-r-VariableDetails-text');
      for (const line of preview.text.split('\n')) {
        // A line that wraps goes on further right than it starts.
        const node = element('div', 'jp-r-VariableDetails-line', line || ' ');
        const indent = line.search(/\S|$/);
        node.style.setProperty('--jp-r-variable-indent', `${indent + 4}ch`);
        text.appendChild(node);
      }
      const out: HTMLElement[] = [text];
      if (preview.truncated) {
        out.push(this._message('There is more, not shown.'));
      }
      return out;
    }
    const rest = extent(preview);
    return [this._table(preview), ...(rest ? [this._message(rest)] : [])];
  }

  private _table({
    content,
    rowNames
  }: Extract<Preview, { kind: 'table' }>): HTMLTableElement {
    const table = element('table', 'jp-r-VariableDetails-table');
    const head = table.createTHead().insertRow();
    if (rowNames) {
      head.appendChild(element('td', ''));
    }
    for (const { name, type, kind } of content) {
      const cell = element('th', '', name);
      cell.scope = 'col';
      cell.dataset.kind = kind;
      cell.appendChild(element('span', 'jp-r-VariableDetails-type', type));
      head.appendChild(cell);
    }
    const body = table.createTBody();
    const missing = content.map(column => new Set(column.missing));
    const rows = content[0]?.values.length ?? 0;
    for (let i = 0; i < rows; i++) {
      const row = body.insertRow();
      if (rowNames) {
        const cell = element('th', '', rowNames[i] ?? '');
        cell.scope = 'row';
        row.appendChild(cell);
      }
      content.forEach(({ kind, values }, j) => {
        const cell = element('td', '', values[i] ?? '');
        cell.dataset.kind = kind;
        cell.classList.toggle('jp-mod-missing', missing[j].has(i));
        row.appendChild(cell);
      });
    }
    return table;
  }

  private _message(text: string): HTMLParagraphElement {
    return element('p', 'jp-r-VariablesPanel-message', text);
  }

  private _resize(height: number): void {
    const most = (this.node.parentElement?.clientHeight ?? 0) - 2 * LEAST;
    const size = Math.max(LEAST, Math.min(height, most));
    this.node.style.setProperty('--jp-r-variable-details', `${size}px`);
  }

  readonly node: HTMLElement;
  private readonly _name: HTMLElement;
  private readonly _type: HTMLElement;
  private readonly _cells: HTMLElement;
  private readonly _content: HTMLElement;
  private _id = '';
  private _shown = '';
}
