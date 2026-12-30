import { UUID } from '@lumino/coreutils';
import { Signal } from '@lumino/signaling';
import type { ISignal } from '@lumino/signaling';

import { isWithin, listRequest, pathId, unwatchRequest } from './protocol';
import type {
  ICode,
  ICodeLinks,
  INodeRequest,
  INodeResult,
  IOpen,
  IPreviewResult,
  IScope,
  IVariable,
  Path,
  Preview
} from './protocol';

/** How many variables of a node to ask for, at first and each time more. */
export const PAGE = 200;

/** The most variables shown of a node. */
export const MAX_COUNT = 1000;

/** How long a variable that changed is shown as such, in milliseconds. */
export const CHANGED_FOR = 2000;

/** What the model needs of a comm: sending to the kernel. */
export interface ISender {
  send(data: Record<string, unknown>): void;
}

/** What a scope or a variable holds, as the kernel last said. */
export interface INode {
  total: number;
  variables: IVariable[];
}

/** The variables of a kernel. */
export interface IKernelVariables {
  scopes: readonly IScope[];
  /** The id of the scope shown. */
  scope: string;
  hidden: boolean;
  /** Whether an answer of the kernel is awaited. */
  pending: boolean;
  /** What the kernel said of a request it couldn't answer, or ''. */
  error: string;
  /** What is at a path, or undefined when the kernel hasn't said. */
  node(path: Path): INode | undefined;
  isExpanded(path: Path): boolean;
  /**
   * How many milliseconds ago the variable at a path was new or changed, or
   * null when it wasn't lately.
   */
  changedSince(path: Path): number | null;
  /** The path of the variable selected in the scope, or null. */
  readonly selected: Path | null;
  /** The preview of the selected variable, or null until the kernel gives it. */
  readonly preview: Preview | null;
  /**
   * The ids of the cells that define a variable, and of those that use it, as
   * their code was when the kernel was last asked. None for a variable that
   * isn't of the session's.
   */
  cells(path: Path): { defines: string[]; uses: string[] };
}

/** Whether the kernel describes a variable in the same way. */
function same(a: IVariable, b: IVariable): boolean {
  return (
    a.kind === b.kind &&
    a.type === b.type &&
    a.value === b.value &&
    a.size === b.size
  );
}

/** The state of a kernel, from its newest comm. */
class Entry implements IKernelVariables {
  constructor(
    public commId: string,
    public sender: ISender,
    public session: string,
    public scopes: IScope[]
  ) {
    this.scope = scopes[0].id;
  }

  get pending(): boolean {
    return this.request !== null;
  }

  node(path: Path): INode | undefined {
    return this.nodes.get(pathId(path));
  }

  isExpanded(path: Path): boolean {
    return this.expanded.has(pathId(path));
  }

  changedSince(path: Path): number | null {
    const at = this.changes.get(pathId(path));
    const since = at === undefined ? CHANGED_FOR : Date.now() - at;
    return since < CHANGED_FOR ? since : null;
  }

  get selected(): Path | null {
    return this.selection?.[0] === this.scope ? this.selection : null;
  }

  get preview(): Preview | null {
    return this.selected && this.previewed;
  }

  cells(path: Path): { defines: string[]; uses: string[] } {
    const scope = this.scopes.find(({ id }) => id === path[0]);
    const having = (names: 'defines' | 'uses') =>
      scope?.kind === 'global' && path.length > 1
        ? [...this.links]
            .filter(([, { links }]) => links[names].includes(path[1]))
            .map(([id]) => id)
        : [];
    return { defines: having('defines'), uses: having('uses') };
  }

  select(path: Path | null): void {
    this.selection = path;
    this.previewed = null;
  }

  /** Of these cells, those whose links aren't known: they are now asked. */
  unread(cells: ICode[]): ICode[] {
    if (!(this.selected || this.linking) || !this.readsCode) {
      return [];
    }
    const ids = new Set(cells.map(({ id }) => id));
    for (const id of [...this.links.keys()]) {
      if (!ids.has(id)) {
        this.links.delete(id);
      }
    }
    return cells.filter(({ id, text }) => this.links.get(id)?.text !== text);
  }

  /** The answer to what was asked of the code of cells. */
  read(code: ICodeLinks[] | null): void {
    if (code === null) {
      this.readsCode = this.asked.length === 0;
      return;
    }
    const texts = new Map(this.asked.map(({ id, text }) => [id, text]));
    for (const links of code) {
      const text = texts.get(links.id);
      if (text !== undefined) {
        this.links.set(links.id, { text, links });
      }
    }
  }

  /** Forgets a node, and what is in it. */
  forget(path: Path): void {
    if (this.selection && isWithin(this.selection, path)) {
      this.select(null);
    }
    for (const paths of [
      this.nodes,
      this.expanded,
      this.counts,
      this.changes
    ]) {
      for (const id of [...paths.keys()]) {
        if (isWithin(JSON.parse(id), path)) {
          paths.delete(id);
        }
      }
    }
  }

  /** The nodes that show: the scope, and what is expanded from it. */
  shown(): INodeRequest[] {
    const out: INodeRequest[] = [];
    const add = (path: Path) => {
      const count = this.counts.get(pathId(path)) ?? PAGE;
      out.push({ path, start: 0, count });
    };
    add([this.scope]);
    const paths = [...this.expanded]
      .map(id => JSON.parse(id) as string[])
      .sort((a, b) => a.length - b.length);
    for (const path of paths) {
      const visible =
        path[0] === this.scope &&
        path.every(
          (_, i) =>
            i < 1 ||
            i === path.length - 1 ||
            this.isExpanded(path.slice(0, i + 1))
        );
      if (visible) {
        add(path);
      }
    }
    return out;
  }

  scope: string;
  hidden = false;
  error = '';
  /** Whether code ran since the kernel was last asked. */
  stale = true;
  /** Whether the kernel sends updates while code runs, on this comm. */
  watching = false;
  /** The request waiting for an answer. */
  request: string | null = null;
  readonly nodes = new Map<string, INode>();
  readonly expanded = new Set<string>();
  /** How many variables to ask of the nodes with more than a page. */
  readonly counts = new Map<string, number>();
  /** When variables were last new or changed. */
  readonly changes = new Map<string, number>();
  /** Whether what is new in the next answer was only hidden before. */
  unhidden = false;
  /** The path of the variable last selected, in any scope. */
  selection: Path | null = null;
  previewed: Preview | null = null;
  /** The id of the path whose preview was last asked, or null. */
  askedPreview: string | null = null;
  /** The cells whose code was last asked. */
  asked: ICode[] = [];
  /** Whether the links are shown without a variable selected. */
  linking = false;
  /** Whether the kernel reads code, as far as is known. */
  readsCode = true;
  /** What the kernel said of the code of cells, by id. */
  readonly links = new Map<string, { text: string; links: ICodeLinks }>();

  /** What the kernel says of nodes, which may be gone, and of the selected. */
  receive(nodes: INodeResult[], preview: IPreviewResult | null): void {
    for (const { path, content } of nodes) {
      if (content) {
        this._compare(path, content.variables);
        this.nodes.set(pathId(path), {
          total: content.total,
          variables: content.variables
        });
      } else {
        this.forget(path);
      }
    }
    if (!this.selection) {
      return;
    }
    const parent = this.node(this.selection.slice(0, -1));
    const key = this.selection[this.selection.length - 1];
    if (parent && !parent.variables.some(variable => variable.key === key)) {
      this.select(null);
    } else if (preview && pathId(preview.path) === pathId(this.selection)) {
      this.previewed = preview.preview;
    }
  }

  /** Notes what is new or changed in a node, if it was known. */
  private _compare(path: Path, variables: IVariable[]): void {
    const now = Date.now();
    for (const [id, at] of this.changes) {
      if (now - at >= CHANGED_FOR) {
        this.changes.delete(id);
      }
    }
    const before = this.node(path);
    if (!before) {
      return;
    }
    const known = new Map(before.variables.map(x => [x.key, x]));
    // Those that weren't listed may not be new.
    const complete = before.variables.length >= before.total && !this.unhidden;
    for (const variable of variables) {
      const previous = known.get(variable.key);
      if (previous ? !same(previous, variable) : complete) {
        this.changes.set(pathId([...path, variable.key]), now);
      }
    }
  }
}

/**
 * The variables of each kernel, by kernel id, and what the user expanded.
 *
 * It asks the kernel only when told to, by `refresh()`: whoever shows the
 * variables does so when they are stale. One request waits at a time, and
 * what changes meanwhile makes the variables stale again.
 */
export class VariablesModel {
  /** Emitted with the id of a kernel whose variables, or state, changed. */
  get changed(): ISignal<this, string> {
    return this._changed;
  }

  get(kernelId: string | null): IKernelVariables | null {
    return (kernelId !== null && this._kernels.get(kernelId)) || null;
  }

  /** The kernels that share their variables. */
  kernels(): string[] {
    return [...this._kernels.keys()];
  }

  /**
   * A new comm. The kernel's process may be the same, as when another page
   * connects to it: what is shown and expanded then stays.
   */
  open(kernelId: string, commId: string, sender: ISender, open: IOpen): void {
    const entry = this._kernels.get(kernelId);
    if (entry?.session === open.session) {
      entry.commId = commId;
      entry.sender = sender;
      entry.request = null;
      entry.stale = true;
      entry.watching = false;
      this.scopes(kernelId, commId, open.scopes);
      return;
    }
    this._kernels.set(
      kernelId,
      new Entry(commId, sender, open.session, open.scopes)
    );
    this._changed.emit(kernelId);
  }

  /** The kernel's comm closed: its variables are gone, if it was the newest. */
  close(kernelId: string, commId: string): void {
    if (this._latest(kernelId, commId)) {
      this.removeKernel(kernelId);
    }
  }

  /** The kernel restarted, died or shut down. */
  removeKernel(kernelId: string): void {
    if (this._kernels.delete(kernelId)) {
      this._changed.emit(kernelId);
    }
  }

  /** New scopes, as when the kernel stops in a function. */
  scopes(kernelId: string, commId: string, scopes: IScope[]): void {
    const entry = this._latest(kernelId, commId);
    if (!entry) {
      return;
    }
    const known = new Set(entry.scopes.map(scope => scope.id));
    const ids = new Set(scopes.map(scope => scope.id));
    for (const id of known) {
      if (!ids.has(id)) {
        entry.forget([id]);
      }
    }
    entry.scopes = scopes;
    if (!ids.has(entry.scope) || !known.has(scopes[0].id)) {
      entry.scope = scopes[0].id;
    }
    entry.stale = true;
    this._changed.emit(kernelId);
  }

  /** Code ran: the variables may have changed. */
  touch(kernelId: string): void {
    this._update(kernelId, () => undefined);
  }

  /**
   * Asks the kernel for what is shown, if it may have changed, and for its
   * updates. When a variable is selected, also for its preview, and for what the
   * cells that changed define and use, as with setLinking().
   */
  refresh(kernelId: string | null, cells: () => ICode[] = () => []): void {
    const entry = this._entry(kernelId);
    if (kernelId === null || !entry || entry.request !== null) {
      return;
    }
    if (!entry.stale && entry.watching) {
      return;
    }
    const request = `${this._id}-${++this._requests}`;
    entry.stale = false;
    entry.watching = true;
    entry.request = request;
    entry.asked = entry.unread(cells());
    entry.askedPreview = entry.selected && pathId(entry.selected);
    try {
      entry.sender.send(
        listRequest(
          request,
          this._id,
          entry.hidden,
          entry.shown(),
          entry.selected,
          entry.asked
        )
      );
    } catch (reason) {
      entry.request = null;
      entry.error = `Could not ask the kernel: ${reason}`;
    }
    this._changed.emit(kernelId);
  }

  /** Asks again, even if an answer is awaited: it may never come. */
  reload(kernelId: string, cells?: () => ICode[]): void {
    this._update(kernelId, entry => {
      entry.request = null;
    });
    this.refresh(kernelId, cells);
  }

  /** The kernel answered: null for the nodes when it couldn't. */
  answered(
    kernelId: string,
    commId: string,
    request: string,
    nodes: INodeResult[] | null,
    message = '',
    preview: IPreviewResult | null = null,
    code: ICodeLinks[] | null = null
  ): void {
    const entry = this._latest(kernelId, commId);
    // Every page gets the answers to the others.
    if (!entry || entry.request !== request) {
      return;
    }
    entry.request = null;
    entry.error = nodes === null ? message || 'The kernel failed' : '';
    entry.receive(nodes ?? [], preview);
    if (nodes !== null) {
      entry.unhidden = false;
      entry.read(code);
      if (
        !preview &&
        entry.selection &&
        entry.askedPreview === pathId(entry.selection)
      ) {
        const message = 'This kernel gives no preview.';
        entry.previewed = { kind: 'none', message };
      }
    }
    this._changed.emit(kernelId);
  }

  /**
   * The kernel sent what changed while code runs. The variables stay as stale
   * as they were: once the code has run, the kernel is asked again.
   */
  updated(
    kernelId: string,
    commId: string,
    watch: string,
    nodes: INodeResult[],
    preview: IPreviewResult | null = null
  ): void {
    const entry = this._latest(kernelId, commId);
    // Every page gets the updates of the others.
    if (entry?.watching && watch === this._id) {
      entry.receive(nodes, preview);
      this._changed.emit(kernelId);
    }
  }

  /** The variables don't show anymore: the kernel can stop its updates. */
  unwatch(kernelId: string | null): void {
    const entry = this._entry(kernelId);
    if (entry?.watching) {
      entry.watching = false;
      try {
        entry.sender.send(unwatchRequest(this._id));
      } catch {
        // The comm is gone, and the updates with it.
      }
    }
  }

  setScope(kernelId: string, scope: string): void {
    this._update(kernelId, entry => {
      if (entry.scopes.some(({ id }) => id === scope)) {
        entry.scope = scope;
      }
    });
  }

  setHidden(kernelId: string, hidden: boolean): void {
    this._update(kernelId, entry => {
      entry.hidden = hidden;
      entry.unhidden = true;
    });
  }

  /** Whether to ask what cells define and use, even if nothing is selected. */
  setLinking(kernelId: string, linking: boolean): void {
    const entry = this._entry(kernelId);
    if (entry && entry.linking !== linking) {
      entry.linking = linking;
      if (linking) {
        this.touch(kernelId);
      }
    }
  }

  /** Selects the variable to preview, or none. */
  select(kernelId: string, path: Path | null): void {
    const selected = this._entry(kernelId)?.selected ?? null;
    if ((selected && pathId(selected)) !== (path && pathId(path))) {
      this._update(kernelId, entry => entry.select(path));
    }
  }

  expand(kernelId: string, path: Path): void {
    this._update(kernelId, entry => {
      entry.expanded.add(pathId(path));
    });
  }

  /**
   * What was expanded in it stays so, for the next time it expands. When what is
   * selected hides, the variable that holds it is selected.
   */
  collapse(kernelId: string, path: Path): void {
    const entry = this._entry(kernelId);
    if (entry?.expanded.delete(pathId(path))) {
      const { selected } = entry;
      if (
        selected &&
        selected.length > path.length &&
        isWithin(selected, path)
      ) {
        this.select(kernelId, path);
      } else {
        this._changed.emit(kernelId);
      }
    }
  }

  /** Asks for more variables of a node. */
  more(kernelId: string, path: Path): void {
    this._update(kernelId, entry => {
      const id = pathId(path);
      const count = (entry.counts.get(id) ?? PAGE) + PAGE;
      entry.counts.set(id, Math.min(count, MAX_COUNT));
    });
  }

  /** Asks for as many variables of a node as can show, if some are missing. */
  most(kernelId: string, path: Path): void {
    const entry = this._entry(kernelId);
    const node = entry?.node(path);
    const id = pathId(path);
    if (
      node &&
      node.variables.length < node.total &&
      entry?.counts.get(id) !== MAX_COUNT
    ) {
      this._update(kernelId, entry => {
        entry.counts.set(id, MAX_COUNT);
      });
    }
  }

  /** Changes what to ask, which makes the variables stale. */
  private _update(kernelId: string, change: (entry: Entry) => void): void {
    const entry = this._entry(kernelId);
    if (entry) {
      change(entry);
      entry.stale = true;
      this._changed.emit(kernelId);
    }
  }

  private _entry(kernelId: string | null): Entry | undefined {
    return kernelId === null ? undefined : this._kernels.get(kernelId);
  }

  private _latest(kernelId: string, commId: string): Entry | undefined {
    const entry = this._kernels.get(kernelId);
    return entry?.commId === commId ? entry : undefined;
  }

  private readonly _kernels = new Map<string, Entry>();
  private readonly _changed = new Signal<this, string>(this);
  /** Tells this page's requests, and updates, from the others'. */
  private readonly _id = UUID.uuid4();
  private _requests = 0;
}
