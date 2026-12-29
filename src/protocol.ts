/**
 * The variables protocol, PROTOCOL.md. The kernel and this extension are
 * released separately: a change that an older side would misunderstand gets
 * a new version.
 */

/** The comm target the kernel opens its comm to. */
export const COMM_TARGET = 'r-jupyter.variables';

/** The versions of the protocol this extension speaks. */
export const PROTOCOL_VERSIONS = [1];

/** Where variables are: the session, or a frame of a stopped kernel. */
export interface IScope {
  id: string;
  name: string;
  kind: string;
}

/** A variable, or an element of one. */
export interface IVariable {
  /** Finds it in its node. Only the kernel knows what it means. */
  key: string;
  name: string;
  kind: string;
  type: string;
  value: string;
  truncated: boolean;
  /** In bytes, or null when the kernel didn't say. */
  size: number | null;
  sizeIsMinimum: boolean;
  hasChildren: boolean;
}

/** The id of a scope, then keys. */
export type Path = readonly string[];

/** What a request asks of a node. */
export interface INodeRequest {
  path: Path;
  start: number;
  count: number;
}

/** What the kernel answers for a node: null when there is nothing there. */
export interface INodeResult {
  path: Path;
  content: { total: number; start: number; variables: IVariable[] } | null;
}

/** What the kernel opens the comm with. */
export interface IOpen {
  session: string;
  scopes: IScope[];
}

/** What to do with the data of a comm_open. */
export type ParseResult =
  | { ok: true; open: IOpen }
  | { ok: false; reason: 'unsupported-version' | 'invalid' };

/** A message the kernel sends on the comm. */
export type CommMessage =
  | { method: 'scopes'; scopes: IScope[] }
  | {
      method: 'list-result';
      request: string;
      /** Null when it is an error. */
      nodes: INodeResult[] | null;
      message: string;
    }
  | { method: 'update'; watch: string; nodes: INodeResult[] };

/** Identifies a path, in maps. */
export function pathId(path: Path): string {
  return JSON.stringify(path);
}

/** Whether a path is another one, or in it. */
export function isWithin(path: Path, ancestor: Path): boolean {
  return ancestor.every((key, i) => path[i] === key);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function string(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function count(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? value
    : null;
}

/** The elements of an array that parse, the others ignored. */
function each<T>(value: unknown, parse: (x: unknown) => T | null): T[] {
  return (Array.isArray(value) ? value : [])
    .map(parse)
    .filter((x): x is T => x !== null);
}

function parseScope(value: unknown): IScope | null {
  const id = isRecord(value) ? string(value.id) : null;
  if (!isRecord(value) || id === null) {
    return null;
  }
  return {
    id,
    name: string(value.name) ?? id,
    kind: string(value.kind) ?? 'other'
  };
}

/** Reads a variable, or returns null for one without a key. */
export function parseVariable(value: unknown): IVariable | null {
  const key = isRecord(value) ? string(value.key) : null;
  if (!isRecord(value) || key === null) {
    return null;
  }
  return {
    key,
    name: string(value.name) ?? key,
    kind: string(value.kind) ?? 'other',
    type: string(value.type) ?? '',
    value: string(value.value) ?? '',
    truncated: value.truncated === true,
    size: count(value.size),
    sizeIsMinimum: value.size_is_minimum === true,
    hasChildren: value.has_children === true
  };
}

function parseNode(value: unknown): INodeResult | null {
  if (!isRecord(value) || !Array.isArray(value.path)) {
    return null;
  }
  const path = value.path.filter((x): x is string => typeof x === 'string');
  if (value.status !== 'ok') {
    return { path, content: null };
  }
  const variables = each(value.variables, parseVariable);
  return {
    path,
    content: {
      total: count(value.total) ?? variables.length,
      start: count(value.start) ?? 0,
      variables
    }
  };
}

/** Reads the data the kernel opens the comm with. */
export function parseOpen(data: unknown): ParseResult {
  if (!isRecord(data)) {
    return { ok: false, reason: 'invalid' };
  }
  const { version } = data;
  if (typeof version !== 'number' || !PROTOCOL_VERSIONS.includes(version)) {
    return { ok: false, reason: 'unsupported-version' };
  }
  const session = string(data.session);
  const scopes = each(data.scopes, parseScope);
  if (session === null || scopes.length === 0) {
    return { ok: false, reason: 'invalid' };
  }
  return { ok: true, open: { session, scopes } };
}

/**
 * Reads a message the kernel sends, or returns null for one this extension
 * doesn't know, or an invalid one, which it ignores.
 */
export function parseMessage(data: unknown): CommMessage | null {
  if (!isRecord(data)) {
    return null;
  }
  if (data.method === 'scopes') {
    const scopes = each(data.scopes, parseScope);
    return scopes.length > 0 ? { method: 'scopes', scopes } : null;
  }
  const watch = string(data.watch);
  if (data.method === 'update' && watch !== null) {
    return { method: 'update', watch, nodes: each(data.nodes, parseNode) };
  }
  const request = string(data.request);
  if (data.method === 'list-result' && request !== null) {
    return {
      method: 'list-result',
      request,
      nodes: data.status === 'ok' ? each(data.nodes, parseNode) : null,
      message: string(data.message) ?? ''
    };
  }
  return null;
}

/**
 * The request that lists nodes, and asks for their updates while code runs,
 * for the frontend that `watch` identifies.
 */
export function listRequest(
  request: string,
  watch: string,
  hidden: boolean,
  nodes: INodeRequest[]
): Record<string, unknown> {
  return { method: 'list', request, watch, hidden, nodes };
}

/** Says that a frontend needs no more updates. */
export function unwatchRequest(watch: string): Record<string, unknown> {
  return { method: 'unwatch', watch };
}
