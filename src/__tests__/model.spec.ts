import { MAX_COUNT, PAGE, VariablesModel } from '../model';
import { FakeComm, answer, opened } from './helpers';

function setup() {
  const model = new VariablesModel();
  const comm = new FakeComm();
  model.open('k1', 'c1', comm, opened());
  return { model, comm };
}

const MODEL = ['global', 'model'];

describe('VariablesModel', () => {
  it('asks for the scope once, when told to', () => {
    const { model, comm } = setup();
    expect(comm.requests).toHaveLength(0);
    model.refresh('k1');
    model.refresh('k1');
    expect(comm.requests).toHaveLength(1);
    expect(comm.last.nodes).toEqual([
      { path: ['global'], start: 0, count: PAGE }
    ]);
    expect(model.get('k1')?.pending).toBe(true);
    answer(model, comm);
    expect(model.get('k1')?.pending).toBe(false);
    expect(model.get('k1')?.node(['global'])?.total).toBe(5);
    // Nothing ran since.
    model.refresh('k1');
    expect(comm.requests).toHaveLength(1);
  });

  it('asks once for all that ran while it waited', () => {
    const { model, comm } = setup();
    model.refresh('k1');
    for (let i = 0; i < 3; i++) {
      model.touch('k1');
      model.refresh('k1');
    }
    expect(comm.requests).toHaveLength(1);
    answer(model, comm);
    model.refresh('k1');
    expect(comm.requests).toHaveLength(2);
  });

  it('asks for what is expanded, if it shows', () => {
    const { model, comm } = setup();
    model.expand('k1', MODEL);
    model.expand('k1', [...MODEL, '2']);
    model.refresh('k1');
    expect(comm.paths).toEqual(['global', 'global/model', 'global/model/2']);
    answer(model, comm);

    model.collapse('k1', MODEL);
    model.touch('k1');
    model.refresh('k1');
    expect(comm.paths).toEqual(['global']);
    answer(model, comm);

    model.expand('k1', MODEL);
    model.refresh('k1');
    expect(comm.paths).toEqual(['global', 'global/model', 'global/model/2']);
  });

  it('forgets what is gone', () => {
    const { model, comm } = setup();
    model.expand('k1', ['global', 'nothing']);
    model.expand('k1', ['global', 'nothing', '1']);
    model.refresh('k1');
    answer(model, comm);
    model.touch('k1');
    model.refresh('k1');
    expect(comm.paths).toEqual(['global']);
  });

  it('asks for more, up to a limit', () => {
    const { model, comm } = setup();
    model.more('k1', ['global']);
    model.refresh('k1');
    expect(comm.last.nodes[0].count).toBe(2 * PAGE);
    for (let i = 0; i < 10; i++) {
      model.more('k1', ['global']);
    }
    model.reload('k1');
    expect(comm.last.nodes[0].count).toBe(MAX_COUNT);
  });

  it('ignores the answers to others, and of older comms', () => {
    const { model, comm } = setup();
    model.refresh('k1');
    model.answered('k1', 'c1', 'other-1', []);
    model.answered('k1', 'c0', comm.last.request, []);
    expect(model.get('k1')?.pending).toBe(true);
  });

  it('keeps what is expanded when the same process opens a comm', () => {
    const { model, comm } = setup();
    model.expand('k1', MODEL);
    model.refresh('k1');
    answer(model, comm);

    const second = new FakeComm();
    model.open('k1', 'c2', second, opened());
    model.close('k1', 'c1');
    expect(model.get('k1')?.isExpanded(MODEL)).toBe(true);
    expect(model.get('k1')?.node(MODEL)).toBeDefined();
    model.refresh('k1');
    expect(second.paths).toEqual(['global', 'global/model']);

    model.open('k1', 'c3', new FakeComm(), opened('session-2'));
    expect(model.get('k1')?.isExpanded(MODEL)).toBe(false);
    expect(model.get('k1')?.node(['global'])).toBeUndefined();
  });

  it('says what the kernel refused, until it answers', () => {
    const { model, comm } = setup();
    model.refresh('k1');
    model.answered('k1', 'c1', comm.last.request, null, 'no');
    expect(model.get('k1')?.error).toBe('no');
    model.reload('k1');
    answer(model, comm);
    expect(model.get('k1')?.error).toBe('');
  });

  it('takes the updates it asked for, and still asks once code ran', () => {
    const { model, comm } = setup();
    const update = (watch: string, total: number, commId = 'c1') =>
      model.updated('k1', commId, watch, [
        { path: ['global'], content: { total, start: 0, variables: [] } }
      ]);
    const total = () => model.get('k1')?.node(['global'])?.total;
    update('', 1);
    expect(total()).toBeUndefined();

    model.refresh('k1');
    answer(model, comm);
    const { watch } = comm.last;
    update(watch, 7);
    expect(total()).toBe(7);
    update('another page', 8);
    update(watch, 9, 'c0');
    expect(total()).toBe(7);
    model.updated('k1', 'c1', watch, [{ path: ['global'], content: null }]);
    expect(total()).toBeUndefined();

    model.refresh('k1');
    expect(comm.requests).toHaveLength(1);
    model.touch('k1');
    model.refresh('k1');
    expect(comm.requests).toHaveLength(2);
  });

  it('stops the updates once, and asks again to get them back', () => {
    const { model, comm } = setup();
    model.unwatch('k1');
    expect(comm.unwatched).toHaveLength(0);
    model.refresh('k1');
    answer(model, comm);
    model.unwatch('k1');
    model.unwatch('k1');
    expect(comm.unwatched).toEqual([comm.last.watch]);
    model.refresh('k1');
    expect(comm.requests).toHaveLength(2);
  });

  it('survives a comm that cannot send', () => {
    const { model } = setup();
    const broken = {
      send: () => {
        throw new Error('disposed');
      }
    };
    model.open('k1', 'c2', broken, opened());
    model.refresh('k1');
    expect(model.get('k1')?.pending).toBe(false);
    expect(model.get('k1')?.error).toContain('disposed');
  });

  it('shows the frame of a stopped kernel, then the session again', () => {
    const { model, comm } = setup();
    const global = opened().scopes[0];
    const frame = (id: string) => ({ id, name: id, kind: 'frame' });
    model.scopes('k1', 'c1', [frame('f1'), global]);
    expect(model.get('k1')?.scope).toBe('f1');
    model.refresh('k1');
    expect(comm.paths).toEqual(['f1']);

    // The user looks at the session, then the kernel steps into a function.
    model.setScope('k1', 'global');
    model.scopes('k1', 'c1', [frame('f1'), global]);
    expect(model.get('k1')?.scope).toBe('global');
    model.scopes('k1', 'c1', [frame('f2'), frame('f1'), global]);
    expect(model.get('k1')?.scope).toBe('f2');
    model.expand('k1', ['f2', 'x']);

    model.scopes('k1', 'c1', [global]);
    expect(model.get('k1')?.scope).toBe('global');
    expect(model.get('k1')?.isExpanded(['f2', 'x'])).toBe(false);
  });

  it('forgets a kernel whose comm closes', () => {
    const { model } = setup();
    const changed = jest.fn();
    model.changed.connect(changed);
    model.close('k1', 'c1');
    expect(model.get('k1')).toBeNull();
    expect(model.kernels()).toEqual([]);
    expect(changed).toHaveBeenCalledTimes(1);
  });
});
