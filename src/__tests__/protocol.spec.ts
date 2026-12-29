import {
  isWithin,
  listRequest,
  parseMessage,
  parseOpen,
  parseVariable,
  pathId
} from '../protocol';

import sent from './answers.json';

describe('parseOpen', () => {
  it('reads what jupyter.variables sends', () => {
    expect(parseOpen(sent.open)).toEqual({
      ok: true,
      open: {
        session: 'session-1',
        scopes: [{ id: 'global', name: 'Global environment', kind: 'global' }]
      }
    });
  });

  it('refuses other versions, and what it cannot read', () => {
    const refused = (data: unknown) => {
      const result = parseOpen(data);
      return result.ok ? null : result.reason;
    };
    expect(refused({ ...sent.open, version: 2 })).toBe('unsupported-version');
    expect(refused({ ...sent.open, scopes: [] })).toBe('invalid');
    expect(refused({ version: 1, scopes: sent.open.scopes })).toBe('invalid');
    expect(refused(null)).toBe('invalid');
  });
});

describe('parseMessage', () => {
  it('reads the answers of jupyter.variables', () => {
    const message = parseMessage(sent.result);
    if (message?.method !== 'list-result' || !message.nodes) {
      throw new Error('not an answer');
    }
    const [global, model, nothing] = message.nodes;
    expect(message.request).toBe('r1');
    expect(global.content?.variables.map(x => [x.name, x.kind])).toEqual([
      ['cars', 'table'],
      ['f', 'function'],
      ['later', 'promise'],
      ['model', 'list'],
      ['words', 'vector']
    ]);
    expect(global.content?.variables[4]).toMatchObject({
      sizeIsMinimum: true,
      truncated: true,
      hasChildren: true
    });
    expect(model.path).toEqual(['global', 'model']);
    expect(model.content?.variables[1]).toMatchObject({
      key: '2',
      name: 'coef',
      type: 'dbl [2]',
      value: '1.5 2'
    });
    expect(nothing.content).toBeNull();
  });

  it('reads errors and scopes', () => {
    expect(
      parseMessage({
        method: 'list-result',
        request: 'r1',
        status: 'error',
        message: 'no'
      })
    ).toEqual({
      method: 'list-result',
      request: 'r1',
      nodes: null,
      message: 'no'
    });
    expect(parseMessage({ method: 'scopes', scopes: [{ id: 'a' }] })).toEqual({
      method: 'scopes',
      scopes: [{ id: 'a', name: 'a', kind: 'other' }]
    });
  });

  it('reads updates', () => {
    expect(
      parseMessage({
        method: 'update',
        watch: 'a',
        nodes: [{ path: ['global'], status: 'gone' }, 1]
      })
    ).toEqual({
      method: 'update',
      watch: 'a',
      nodes: [{ path: ['global'], content: null }]
    });
    expect(parseMessage({ method: 'update', nodes: [] })).toBeNull();
  });

  it('ignores what it does not know', () => {
    expect(parseMessage({ method: 'later' })).toBeNull();
    expect(parseMessage({ method: 'list-result' })).toBeNull();
    expect(parseMessage({ method: 'scopes', scopes: [] })).toBeNull();
    expect(parseMessage('x')).toBeNull();
  });
});

describe('parseVariable', () => {
  it('needs only a key', () => {
    expect(parseVariable({ key: 'x', size: -1 })).toEqual({
      key: 'x',
      name: 'x',
      kind: 'other',
      type: '',
      value: '',
      truncated: false,
      size: null,
      sizeIsMinimum: false,
      hasChildren: false
    });
    expect(parseVariable({ name: 'x' })).toBeNull();
  });
});

describe('paths', () => {
  it('are compared by key', () => {
    expect(isWithin(['global', 'a', '1'], ['global', 'a'])).toBe(true);
    expect(isWithin(['global', 'a'], ['global', 'a'])).toBe(true);
    expect(isWithin(['global'], ['global', 'a'])).toBe(false);
    expect(pathId(['a,b'])).not.toBe(pathId(['a', 'b']));
  });
});

describe('listRequest', () => {
  it('is what the protocol says', () => {
    const nodes = [{ path: ['global'], start: 0, count: 200 }];
    expect(listRequest('r1', 'page', true, nodes)).toEqual({
      method: 'list',
      request: 'r1',
      watch: 'page',
      hidden: true,
      nodes
    });
  });
});
