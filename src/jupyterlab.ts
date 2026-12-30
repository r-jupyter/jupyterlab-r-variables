import type { JupyterFrontEnd } from '@jupyterlab/application';
import type { ISessionContext } from '@jupyterlab/apputils';
import type { ICodeCellModel } from '@jupyterlab/cells';
import type { Notebook } from '@jupyterlab/notebook';
import type { KernelMessage } from '@jupyterlab/services';
import { Signal } from '@lumino/signaling';
import type { ISignal } from '@lumino/signaling';
import type { Widget } from '@lumino/widgets';

/** The session context of a widget, if it has one, as notebooks do. */
function sessionContextOf(widget: Widget | null): ISessionContext | null {
  const context = (widget as { sessionContext?: ISessionContext } | null)
    ?.sessionContext;
  return context?.kernelChanged !== undefined ? context : null;
}

/** A code cell of a notebook. */
export interface ICell {
  id: string;
  text: string;
  /** Null when it hasn't run. */
  executionCount: number | null;
  /** Makes it the active cell, and shows it. */
  show(): void;
}

/** The code cells of a widget, if it is a notebook. */
export function cellsOf(widget: Widget | null): ICell[] {
  const notebook = (widget as { content?: Notebook } | null)?.content;
  if (!Array.isArray(notebook?.widgets) || !notebook.model?.cells) {
    return [];
  }
  const out: ICell[] = [];
  notebook.widgets.forEach(cell => {
    if (cell.model.type !== 'code') {
      return;
    }
    const { id, sharedModel, executionCount } = cell.model as ICodeCellModel;
    out.push({
      id,
      text: sharedModel.getSource(),
      executionCount,
      show: () => {
        const index = notebook.widgets.indexOf(cell);
        if (index >= 0) {
          notebook.deselectAll();
          notebook.activeCellIndex = index;
          void notebook.scrollToCell(cell, 'smart');
        }
      }
    });
  });
  return out;
}

/**
 * The kernel of the current widget of the shell: a notebook, a console, or
 * any other widget with a session context. The panel shows that kernel's
 * variables.
 */
export class CurrentKernel {
  constructor(shell: JupyterFrontEnd.IShell) {
    this._shell = shell;
    shell.currentChanged?.connect(this._onCurrentChanged, this);
    this._onCurrentChanged();
  }

  /** The id of the current widget's kernel, or null. */
  get id(): string | null {
    return this._id;
  }

  /** The code cells of the current widget, if it is a notebook. */
  cells(): ICell[] {
    return cellsOf(this._shell.currentWidget);
  }

  /** Emitted when the current widget's kernel changes. */
  get changed(): ISignal<this, void> {
    return this._changed;
  }

  private _onCurrentChanged(): void {
    const context = sessionContextOf(this._shell.currentWidget);
    if (context !== this._context) {
      this._context?.kernelChanged.disconnect(this._refresh, this);
      this._context = context;
      this._context?.kernelChanged.connect(this._refresh, this);
    }
    this._refresh();
  }

  private _refresh(): void {
    const id = this._context?.session?.kernel?.id ?? null;
    if (id !== this._id) {
      this._id = id;
      this._changed.emit();
    }
  }

  private readonly _shell: JupyterFrontEnd.IShell;
  private readonly _changed = new Signal<this, void>(this);
  private _context: ISessionContext | null = null;
  private _id: string | null = null;
}

/**
 * Whether a message says that code finished running, from any client. The
 * requests of this extension also make the kernel busy, then idle: asking
 * again after those would never end.
 */
export function codeRan(msg: KernelMessage.IIOPubMessage): boolean {
  const parent = msg.parent_header as { msg_type?: string };
  return (
    msg.header.msg_type === 'status' &&
    (msg.content as { execution_state?: string }).execution_state === 'idle' &&
    parent.msg_type === 'execute_request'
  );
}
