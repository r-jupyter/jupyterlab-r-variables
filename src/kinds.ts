import { LabIcon } from '@jupyterlab/ui-components';

/**
 * What kinds of variables look like (PROTOCOL.md, "Variables"): an icon for the
 * kinds that people tell apart at a glance, not one for each.
 */

function icon(name: string, svg: string): LabIcon {
  return new LabIcon({
    name: `@r-jupyter/jupyterlab-variables:${name}`,
    svgstr:
      '<svg xmlns="http://www.w3.org/2000/svg" width="16" viewBox="0 0 16 16">' +
      '<g class="jp-icon3 jp-icon-selectable" fill="#616161" ' +
      `fill-rule="evenodd">${svg}</g></svg>`
  });
}

/** A grid, with its header. */
const table = icon(
  'table',
  '<path d="M2 2h12v12H2zm1.2 4v2.4h4.2V6zm5.4 0v2.4h4.2V6zM3.2 9.6v3.2h4.2' +
    'V9.6zm5.4 0v3.2h4.2V9.6z"/>'
);

/** Lines, each with its mark. */
const list = icon(
  'list',
  '<path d="M2 3h2v2H2zm4 0h8v2H6zM2 7h2v2H2zm4 0h8v2H6zM2 11h2v2H2zm4 0h8v2H6z"/>'
);

/** Elements between brackets. */
const vector = icon(
  'vector',
  '<path d="M1.5 3H5v1.3H2.8v7.4H5V13H1.5zM14.5 3H11v1.3h2.2v7.4H11V13h3.5z' +
    'M4.3 7.2h1.7v1.7H4.3zm2.9 0h1.7v1.7H7.2zm2.8 0h1.7v1.7H10z"/>'
);

/** One element. */
const scalar = icon('scalar', '<circle cx="8" cy="8" r="2.6"/>');

/** An f. */
const fun = icon(
  'function',
  '<path d="M11.6 2.2v1.5c-1.9-.4-2.5.1-2.8 1.8L8.7 6.4h2v1.4' +
    'H8.5l-.7 3.9c-.4 2.1-1.7 2.7-4 2.2v-1.5c1.6.3 2.2 0 ' +
    '2.5-1.3l.6-3.3H5.2V6.4h1.9l.2-1.2c.4-2.5 1.9-3.5 4.3-3z"/>'
);

/** A box in a box. */
const environment = icon(
  'environment',
  '<path d="M2 2h12v12H2zm1.3 1.3v9.4h9.4V3.3zM5.5 5.5h5v5h-5z"/>'
);

/** A cube. */
const object = icon(
  'object',
  '<path d="M8 1.5l5.7 3.2v6.6L8 14.5l-5.7-3.2V4.7zm0 1.5L4.3 ' +
    '5.1 8 7.2l3.7-2.1zM3.6 6.2v4.4l3.7 2.1V8.3zm8.8 0L8.7 ' +
    '8.3v4.4l3.7-2.1z"/>'
);

/** Angle brackets. */
const code = icon(
  'code',
  '<path d="M5.5 3.5l1 1L3 8l3.5 3.5-1 1L1 8zm5 0l-1 1L13 8l-3.5 ' +
    '3.5 1 1L15 8z"/>'
);

/** An hourglass: what isn't evaluated. */
const waiting = icon(
  'waiting',
  '<path d="M3.5 1.5h9v2.3L9.3 8l3.2 4.2v2.3h-9v-2.3L6.7 8 3.5 ' +
    '3.8zm1.3 1.3v.6L8 7.5l3.2-4.1v-.6z"/>'
);

const ICONS: Record<string, LabIcon> = {
  null: scalar,
  boolean: scalar,
  number: scalar,
  string: scalar,
  bytes: scalar,
  vector,
  list,
  table,
  function: fun,
  environment,
  object,
  code,
  promise: waiting,
  active: waiting,
  missing: waiting,
  dots: waiting,
  other: scalar
};

/** The icon of a kind, or that of `other` for one that isn't known. */
export function kindIcon(kind: string): LabIcon {
  return Object.prototype.hasOwnProperty.call(ICONS, kind)
    ? ICONS[kind]
    : ICONS.other;
}

/** The groups, in the order they show. */
export const GROUPS = ['Data', 'Values', 'Functions'] as const;

/** The group of a kind: what holds data, functions, and all the others. */
export function kindGroup(kind: string): (typeof GROUPS)[number] {
  switch (kind) {
    case 'table':
    case 'list':
    case 'object':
    case 'environment':
      return 'Data';
    case 'function':
      return 'Functions';
    default:
      return 'Values';
  }
}
