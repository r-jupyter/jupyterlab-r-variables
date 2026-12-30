import type { JupyterFrontEnd } from '@jupyterlab/application';
import { Signal } from '@lumino/signaling';
import { Widget } from '@lumino/widgets';

import type { VariablesModel } from '../model';
import { parseMessage, parseOpen } from '../protocol';
import type { ICodeLinks, IOpen, IPreviewResult } from '../protocol';

import sent from './answers.json';

/** What the model sends to the kernel. */
export interface IRequest {
  method: string;
  request: string;
  watch: string;
  hidden: boolean;
  nodes: { path: string[]; start: number; count: number }[];
  preview?: { path: string[] };
  code?: { id: string; text: string }[];
}

/** A comm to the kernel that keeps what it is sent. */
export class FakeComm {
  send(data: Record<string, unknown>): void {
    if (data.method === 'unwatch') {
      this.unwatched.push(data.watch as string);
    } else {
      this.requests.push(data as unknown as IRequest);
    }
  }

  get last(): IRequest {
    return this.requests[this.requests.length - 1];
  }

  /** The paths of the latest request. */
  get paths(): string[] {
    return this.last.nodes.map(node => node.path.join('/'));
  }

  readonly requests: IRequest[] = [];
  readonly unwatched: string[] = [];
}

/** What jupyter.variables opens the comm with. */
export function opened(session = 'session-1'): IOpen {
  const result = parseOpen({ ...sent.open, session });
  if (!result.ok) {
    throw new Error('invalid fixture');
  }
  return result.open;
}

/** Answers the latest request as jupyter.variables did, with a preview. */
export function answer(
  model: VariablesModel,
  comm: FakeComm,
  preview: IPreviewResult | null = null,
  code: ICodeLinks[] | null = null
): void {
  const message = parseMessage(sent.result);
  if (message?.method !== 'list-result') {
    throw new Error('invalid fixture');
  }
  model.answered(
    'k1',
    'c1',
    comm.last.request,
    message.nodes,
    '',
    preview,
    code
  );
}

/** The current widget, with cells, of which only the first ran. */
export function notebookOf(sources: string[]) {
  const notebook = {
    model: { cells: {} },
    widgets: sources.map((source, i) => ({
      model: {
        type: 'code',
        id: String(i),
        executionCount: i === 0 ? 1 : null,
        sharedModel: { getSource: () => source }
      }
    })),
    activeCellIndex: 0,
    deselectAll: () => undefined,
    scrollToCell: () => Promise.resolve()
  };
  const widget = Object.assign(new Widget(), { content: notebook });
  return { widget, notebook };
}

/** A shell whose current widget is a notebook on kernel k1. */
export function shell(current: Widget = new Widget()): JupyterFrontEnd.IShell {
  const widget = current as Widget & { sessionContext: unknown };
  widget.sessionContext = {
    session: { kernel: { id: 'k1' } },
    kernelChanged: new Signal<unknown, unknown>({})
  };
  return {
    currentWidget: widget,
    currentChanged: new Signal<unknown, unknown>({})
  } as unknown as JupyterFrontEnd.IShell;
}
