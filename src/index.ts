import type {
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';
import { Clipboard } from '@jupyterlab/apputils';
import type { ISessionContext } from '@jupyterlab/apputils';
import type { ICodeCellModel } from '@jupyterlab/cells';
import { IConsoleTracker } from '@jupyterlab/console';
import { INotebookTracker } from '@jupyterlab/notebook';
import type { Kernel } from '@jupyterlab/services';
import { LabIcon } from '@jupyterlab/ui-components';

import { CapabilityAnnouncer } from './capabilities';
import { CurrentKernel, codeRan } from './jupyterlab';
import { VariablesModel } from './model';
import { VariablesPanel } from './panel';
import {
  COMM_TARGET,
  PROTOCOL_VERSIONS,
  parseMessage,
  parseOpen
} from './protocol';

/** The id of the panel, in the right area. */
const PANEL_ID = 'r-jupyter-variables';

namespace CommandIDs {
  export const copyName = 'r-jupyter-variables:copy-name';
  export const copyValue = 'r-jupyter-variables:copy-value';
  export const showCell = 'r-jupyter-variables:show-cell';
}

/** Names and their values. */
const variablesIcon = new LabIcon({
  name: '@r-jupyter/jupyterlab-variables:variables',
  svgstr:
    '<svg xmlns="http://www.w3.org/2000/svg" width="16" viewBox="0 0 24 24">' +
    '<path class="jp-icon3" fill="#616161" d="M3 5h6v3H3zm8 0h10v3H11zm-8 5.5' +
    'h6v3H3zm8 0h10v3H11zM3 16h6v3H3zm8 0h10v3H11z"/></svg>'
});

/**
 * Kernel statuses after which the state of the kernel's previous process is
 * gone (PROTOCOL.md, "Lifecycle").
 */
const ENDED: Kernel.Status[] = ['restarting', 'autorestarting', 'dead'];

/**
 * Registers the comm target on a kernel connection, and forgets the kernel's
 * variables when it restarts. JupyterLab keeps the targets of a connection
 * across restarts, so once is enough.
 */
function registerTarget(
  kernel: Kernel.IKernelConnection,
  model: VariablesModel
): void {
  const kernelId = kernel.id;
  kernel.statusChanged.connect((_, status) => {
    if (ENDED.includes(status)) {
      model.removeKernel(kernelId);
    }
  });
  kernel.disposed.connect(() => {
    model.removeKernel(kernelId);
  });
  kernel.iopubMessage.connect((_, msg) => {
    if (codeRan(msg)) {
      model.touch(kernelId);
    }
  });
  // The callback must not throw: JupyterLab would close the comm.
  kernel.registerCommTarget(COMM_TARGET, (comm, msg) => {
    const result = parseOpen(msg.content.data);
    if (!result.ok) {
      console.warn(
        `${COMM_TARGET}: ignored comm ${comm.commId}: ${result.reason}`
      );
      comm.close(
        result.reason === 'unsupported-version'
          ? { reason: result.reason, versions: PROTOCOL_VERSIONS }
          : { reason: result.reason }
      );
      return;
    }
    const { commId } = comm;
    comm.onMsg = msg => {
      const message = parseMessage(msg.content.data);
      if (message?.method === 'list-result') {
        model.answered(
          kernelId,
          commId,
          message.request,
          message.nodes,
          message.message,
          message.preview,
          message.code
        );
      } else if (message?.method === 'update') {
        const { watch, nodes, preview } = message;
        model.updated(kernelId, commId, watch, nodes, preview);
      } else if (message?.method === 'scopes') {
        model.scopes(kernelId, commId, message.scopes);
      }
    };
    comm.onClose = () => {
      model.close(kernelId, commId);
    };
    model.open(
      kernelId,
      commId,
      { send: data => void comm.send(data as never) },
      result.open
    );
  });
}

/** Registers the comm target on each kernel the session connects to. */
function watch(
  sessionContext: ISessionContext,
  model: VariablesModel,
  registered: WeakSet<Kernel.IKernelConnection>
): void {
  const connect = () => {
    const kernel = sessionContext.session?.kernel;
    // A connection that doesn't handle comms shares the variables of the one
    // that does.
    if (kernel && kernel.handleComms && !registered.has(kernel)) {
      registered.add(kernel);
      registerTarget(kernel, model);
    }
  };
  sessionContext.kernelChanged.connect(connect);
  sessionContext.disposed.connect(() => {
    sessionContext.kernelChanged.disconnect(connect);
  });
  connect();
}

const plugin: JupyterFrontEndPlugin<void> = {
  id: '@r-jupyter/jupyterlab-variables:plugin',
  description: 'Shows the variables of a kernel, and what they hold',
  autoStart: true,
  optional: [INotebookTracker, IConsoleTracker],
  activate: (
    app: JupyterFrontEnd,
    notebooks: INotebookTracker | null,
    consoles: IConsoleTracker | null
  ) => {
    const model = new VariablesModel();
    const registered = new WeakSet<Kernel.IKernelConnection>();

    const panel = new VariablesPanel(model, new CurrentKernel(app.shell));
    panel.id = PANEL_ID;
    panel.title.icon = variablesIcon;
    panel.title.caption = 'Variables';
    app.shell.add(panel, 'right', { rank: 890 });

    // What a menu opened on a row can copy.
    const clicked = () => {
      const node = app.contextMenuHitTest(() => true);
      return node ? panel.variableAt(node) : null;
    };
    app.commands.addCommand(CommandIDs.copyName, {
      label: 'Copy Name',
      caption: 'Copy the name of the variable',
      execute: () => {
        const variable = clicked();
        if (variable) {
          Clipboard.copyToSystem(variable.name);
        }
      }
    });
    app.commands.addCommand(CommandIDs.copyValue, {
      label: () =>
        clicked()?.truncated ? 'Copy Start of Value' : 'Copy Value',
      caption: 'Copy the value of the variable, as it shows',
      isEnabled: () => !!clicked()?.value,
      execute: () => {
        const variable = clicked();
        if (variable) {
          Clipboard.copyToSystem(variable.value);
        }
      }
    });
    [CommandIDs.copyName, CommandIDs.copyValue].forEach((command, rank) => {
      app.contextMenu.addItem({ command, rank, selector: '.jp-r-Variable' });
    });

    // A click on a cell, also to open its menu, makes it the active one.
    const activeCount = () => {
      const model = notebooks?.activeCell?.model;
      return model?.type === 'code'
        ? (model as ICodeCellModel).executionCount
        : null;
    };
    app.commands.addCommand(CommandIDs.showCell, {
      label: 'Show Variables Defined in Cell',
      caption: 'Show the variables that this cell defines, in the panel',
      isEnabled: () => activeCount() !== null,
      execute: () => {
        const count = activeCount();
        if (count !== null) {
          app.shell.activateById(PANEL_ID);
          panel.showCell(count);
        }
      }
    });
    app.contextMenu.addItem({
      command: CommandIDs.showCell,
      rank: 100,
      selector: '.jp-Notebook .jp-CodeCell'
    });

    // Kernels can tell that this frontend speaks the protocol, and open
    // their comm.
    const announcer = new CapabilityAnnouncer({
      [COMM_TARGET]: { protocols: PROTOCOL_VERSIONS }
    });

    // A kernel shut down, from this page or elsewhere, takes its variables.
    app.serviceManager.kernels.runningChanged.connect((_, running) => {
      const alive = new Set(running.map(({ id }) => id));
      for (const kernelId of model.kernels()) {
        if (!alive.has(kernelId)) {
          model.removeKernel(kernelId);
        }
      }
    });

    // The comm target first: the kernel may open a comm as soon as it hears.
    const follow = (sessionContext: ISessionContext) => {
      watch(sessionContext, model, registered);
      announcer.watch(sessionContext);
    };
    for (const tracker of [notebooks, consoles]) {
      tracker?.forEach(widget => follow(widget.sessionContext));
      tracker?.widgetAdded.connect((_, widget) =>
        follow(widget.sessionContext)
      );
    }
  }
};

export default plugin;
