import { KernelMessage } from '@jupyterlab/services';

import { codeRan } from '../jupyterlab';

function status(state: string, parent: string): KernelMessage.IIOPubMessage {
  const msg = KernelMessage.createMessage({
    channel: 'iopub',
    msgType: 'status',
    session: 's',
    content: { execution_state: state as 'idle' }
  });
  msg.parent_header = { msg_type: parent } as never;
  return msg;
}

describe('codeRan', () => {
  it('is true when code finished, not after our own requests', () => {
    expect(codeRan(status('idle', 'execute_request'))).toBe(true);
    expect(codeRan(status('busy', 'execute_request'))).toBe(false);
    expect(codeRan(status('idle', 'comm_msg'))).toBe(false);
  });
});
