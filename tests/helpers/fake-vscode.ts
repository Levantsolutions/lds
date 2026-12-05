/**
 * A small stand-in for the parts of the VS Code API the Less Usage extension
 * uses. Tests script the customer's answers and read back what was shown.
 */
type Listener<T> = (e: T) => void;

export class EventEmitter<T = void> {
  private listeners: Listener<T>[] = [];
  event = (l: Listener<T>) => {
    this.listeners.push(l);
    return { dispose: () => (this.listeners = this.listeners.filter((x) => x !== l)) };
  };
  fire(e: T) {
    for (const l of this.listeners) l(e);
  }
  dispose() {}
}

export class Uri {
  private constructor(readonly scheme: string, readonly fsPath: string, private readonly raw: string) {}
  static parse(s: string) {
    return new Uri(s.split(":")[0]!, "", s);
  }
  static file(p: string) {
    return new Uri("file", p, `file://${p}`);
  }
  toString() {
    return this.raw;
  }
}

export class McpStdioServerDefinition {
  cwd?: Uri;
  constructor(readonly label: string, public command: string, public args: string[] = [], public env: Record<string, string> = {}, public version?: string) {}
}

export const StatusBarAlignment = { Left: 1, Right: 2 };
export const ProgressLocation = { Notification: 15 };

/** What the test sees and controls. */
export const fake = {
  appName: "Visual Studio Code",
  opened: [] as string[],
  onOpen: (_url: string) => {},
  messages: [] as Array<{ level: "info" | "warn"; text: string; buttons: string[] }>,
  answer: (_text: string, _buttons: string[]): string | undefined => undefined,
  progress: [] as string[],
  commands: new Map<string, () => unknown>(),
  providers: new Map<string, any>(),
  status: { text: "", tooltip: "", command: "", show() {}, dispose() {} },
  reset() {
    this.opened = [];
    this.messages = [];
    this.progress = [];
    this.commands.clear();
    this.providers.clear();
  },
};

const message = (level: "info" | "warn") => async (text: string, ...buttons: string[]) => {
  fake.messages.push({ level, text, buttons });
  return fake.answer(text, buttons);
};

export const window = {
  createStatusBarItem: () => fake.status,
  showInformationMessage: message("info"),
  showWarningMessage: message("warn"),
  showQuickPick: async () => undefined,
  withProgress: async (opts: { title: string }, task: (p: { report(v: { message?: string }): void }, t: { isCancellationRequested: boolean }) => Promise<unknown>) => {
    fake.progress.push(opts.title);
    return task({ report: (v) => v.message && fake.progress.push(v.message) }, { isCancellationRequested: false });
  },
};

export const env = {
  get appName() {
    return fake.appName;
  },
  openExternal: async (uri: Uri) => {
    fake.opened.push(uri.toString());
    fake.onOpen(uri.toString());
    return true;
  },
};

export const commands = {
  registerCommand: (id: string, fn: () => unknown) => {
    fake.commands.set(id, fn);
    return { dispose() {} };
  },
};

export const workspace = {
  workspaceFolders: [] as Array<{ uri: Uri }>,
  onDidChangeWorkspaceFolders: () => ({ dispose() {} }),
};

export const lm = {
  registerMcpServerDefinitionProvider: (id: string, provider: unknown) => {
    fake.providers.set(id, provider);
    return { dispose() {} };
  },
};
