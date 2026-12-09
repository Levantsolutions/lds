/**
 * Less Usage for VS Code, Grok Build (Cursor) and Devin Desktop (Windsurf).
 *
 * After install, one notification: "Connect". The browser opens the Allow
 * page; one click there, and Less Usage is on for this editor and for the
 * other coding apps found on this computer (Claude Code, Codex, Gemini CLI,
 * GitHub Copilot CLI, Cline, Kiro, Antigravity, Cursor, Windsurf). Nothing is
 * typed or copied.
 *
 * What it does on the computer:
 *  - keeps the Less Usage program in a fixed folder (so other apps can start it);
 *  - registers it with this editor (VS Code: through the editor's MCP API);
 *  - adds it to the other apps' own settings, with the customer's one click,
 *    and takes it out again with "Turn off Less Usage in other apps" or on uninstall.
 * It never logs, and never reads files itself.
 */
import path from "node:path";
import * as vscode from "vscode";
import { APP_LABELS, PROGRAM_FILE, connectApps, detectApps, disconnectApps, type AppId, type AppResult, type Runtime } from "../../node/src/apps";
import { readConfig, updateConfig } from "../../node/src/config";
import { PROVIDER_NAMES, forgetLicense, providerForKey } from "../../node/src/selfhost";
import { Connector, type ConnectApp } from "../../node/src/connect";
import { installProgram } from "../../node/src/program";

declare const __LU_SITE__: string;
declare const __LU_VERSION__: string;

const SITE = (process.env.LESSUSAGE_ENDPOINT || (typeof __LU_SITE__ === "string" ? __LU_SITE__ : "https://lessusage.netlify.app")).replace(/\/+$/, "");
const VERSION = typeof __LU_VERSION__ === "string" ? __LU_VERSION__ : "0.0.0-dev";

const CONSENT = "lessUsage.appsConsent"; // the apps the customer turned Less Usage on for
const SNOOZE = "lessUsage.promptSnoozedUntil";

/** Which editor this is. Grok Build (ex-Cursor) and Devin Desktop (ex-Windsurf) still say so in their names. */
function hostApp(): ConnectApp {
  const name = vscode.env.appName.toLowerCase();
  if (name.includes("cursor") || name.includes("grok")) return "cursor";
  if (name.includes("windsurf") || name.includes("devin")) return "windsurf";
  return "vscode";
}

/** The other apps that get Less Usage through their settings files. In Cursor and Windsurf, that includes the editor itself. */
function otherApps(): AppId[] {
  const host = hostApp();
  const found = detectApps();
  if ((host === "cursor" || host === "windsurf") && !found.includes(host)) found.push(host);
  return found;
}

const hostLabel = () => ({ vscode: "VS Code", cursor: APP_LABELS.cursor, windsurf: APP_LABELS.windsurf })[hostApp() as "vscode" | "cursor" | "windsurf"];

/** "A", "A and B", "A, B and C". */
function and(labels: string[]): string {
  return labels.length <= 1 ? labels.join("") : `${labels.slice(0, -1).join(", ")} and ${labels.at(-1)}`;
}

function listLabels(ids: AppId[]): string {
  return and([...new Set([hostLabel(), ...ids.map((id) => APP_LABELS[id])])]);
}

function installAgent(context: vscode.ExtensionContext): Runtime {
  // The editor's runtime is Electron: without Node on the computer, it runs the program (ELECTRON_RUN_AS_NODE).
  return installProgram(path.join(context.extensionPath, "dist", PROGRAM_FILE));
}

class Extension {
  private readonly status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 50);
  private readonly changed = new vscode.EventEmitter<void>();
  private runtime: Runtime;
  private connecting = false;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.runtime = installAgent(context);
    context.subscriptions.push(this.status, this.changed);
    this.status.command = "lessUsage.menu";
    this.registerWithEditor();
    context.subscriptions.push(
      vscode.commands.registerCommand("lessUsage.connect", () => this.connect()),
      vscode.commands.registerCommand("lessUsage.menu", () => this.menu()),
      vscode.commands.registerCommand("lessUsage.turnOffOtherApps", () => this.turnOffOtherApps()),
      vscode.commands.registerCommand("lessUsage.ownKey", () => this.ownKey()),
      vscode.commands.registerCommand("lessUsage.forgetOwnKey", () => this.forgetOwnKey()),
    );
    this.refreshStatus();
  }

  private get consent(): AppId[] {
    return this.context.globalState.get<AppId[]>(CONSENT) ?? [];
  }

  /** VS Code: offer the server through the editor's own MCP API, so nothing is written to its settings. */
  private registerWithEditor(): void {
    const lm = (vscode as any).lm;
    const Def = (vscode as any).McpStdioServerDefinition;
    if (hostApp() !== "vscode" || typeof lm?.registerMcpServerDefinitionProvider !== "function" || typeof Def !== "function") return;
    const rt = { command: process.execPath, env: { ELECTRON_RUN_AS_NODE: "1" } };
    this.context.subscriptions.push(
      lm.registerMcpServerDefinitionProvider("lessUsage", {
        onDidChangeMcpServerDefinitions: this.changed.event,
        provideMcpServerDefinitions: () => {
          if (!readConfig().apiKey) return [];
          const folders = (vscode.workspace.workspaceFolders ?? []).filter((f) => f.uri.scheme === "file").map((f) => f.uri.fsPath);
          const def = new Def("Less Usage", rt.command, [this.runtime.script, "mcp", "--app", "vscode", ...folders], rt.env, VERSION);
          if (folders[0]) def.cwd = vscode.Uri.file(folders[0]);
          return [def];
        },
      }),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.changed.fire()),
    );
  }

  private refreshStatus(): void {
    const on = !!readConfig().apiKey;
    this.status.text = on ? "$(check) Less Usage" : "$(plug) Less Usage";
    this.status.tooltip = on ? "Less Usage is on. Click for options." : "Less Usage isn't connected. Click to connect.";
    this.status.show();
  }

  /** On start: keep every app's entry current, or invite the customer to connect. */
  async start(): Promise<void> {
    if (readConfig().apiKey) {
      if (this.consent.length) this.applyApps(this.consent.filter((id) => otherApps().includes(id)), false);
      else if (otherApps().length) void this.offerApps();
      return;
    }
    const snoozed = this.context.globalState.get<number>(SNOOZE) ?? 0;
    if (Date.now() < snoozed) return;
    const choice = await vscode.window.showInformationMessage(
      `Less Usage keeps big files out of your AI chats, so you use less of your plan. Connect it to ${listLabels(otherApps())}?`,
      "Connect",
      "Not now",
    );
    if (choice === "Connect") await this.connect();
    else if (choice === "Not now") await this.context.globalState.update(SNOOZE, Date.now() + 7 * 86_400_000);
  }

  /** Already connected (for example, by the Claude desktop add-on): one click turns it on for the apps found. */
  private async offerApps(): Promise<void> {
    const apps = otherApps();
    const choice = await vscode.window.showInformationMessage(`Less Usage is connected on this computer. Turn it on for ${listLabels(apps)}?`, "Turn on", "Not now");
    if (choice === "Turn on") this.applyApps(apps, true);
  }

  async connect(): Promise<void> {
    if (this.connecting) return;
    if (readConfig().apiKey) {
      this.applyApps(otherApps(), true);
      return;
    }
    this.connecting = true;
    try {
      const connector = new Connector({
        endpoint: SITE,
        app: hostApp(),
        userAgent: `lessusage-vscode/${VERSION}`,
        open: (url) => {
          void vscode.env.openExternal(vscode.Uri.parse(url));
          return true;
        },
      });
      const outcome = await vscode.window.withProgress(
        { location: vscode.ProgressLocation.Notification, title: "Less Usage: click Allow in the browser window that just opened", cancellable: true },
        async (progress, token) => {
          let r = await connector.connect(0);
          if (r.status === "waiting") progress.report({ message: `The page shows the code ${r.pending.userCode}.` });
          while (r.status === "waiting" && !token.isCancellationRequested && Date.now() < r.pending.expiresAt) r = await connector.connect(2_000);
          return token.isCancellationRequested ? null : r;
        },
      );
      if (!outcome) {
        connector.forget();
        return;
      }
      if (outcome.status === "connected") {
        this.refreshStatus();
        this.changed.fire();
        this.applyApps(otherApps(), true);
      } else if (outcome.status !== "waiting") {
        void vscode.window.showWarningMessage(`Less Usage: ${outcome.message}`, "Try again").then((c) => c && this.connect());
      }
    } finally {
      this.connecting = false;
    }
  }

  private applyApps(ids: AppId[], announce: boolean): void {
    const results = connectApps(this.runtime, ids);
    const ok = results.filter((r) => r.status === "connected").map((r) => r.id);
    void this.context.globalState.update(CONSENT, [...new Set([...this.consent, ...ok])]);
    this.refreshStatus();
    if (!announce) return;
    const failed = results.filter((r) => r.status === "failed");
    const restart = ok.length ? ` Start a new chat or session in ${and(ok.map((id) => APP_LABELS[id]))} to begin saving.` : "";
    void vscode.window.showInformationMessage(`Less Usage is on for ${listLabels(ok)}.${restart}`);
    if (failed.length) void vscode.window.showWarningMessage(`Less Usage couldn't be added to ${failed.map(describe).join("; ")}.`);
  }

  private turnOffOtherApps(): void {
    const results = disconnectApps(this.consent.length ? this.consent : undefined);
    void this.context.globalState.update(CONSENT, []);
    const off = results.filter((r) => r.status === "removed").map((r) => r.label);
    void vscode.window.showInformationMessage(off.length ? `Less Usage is off in ${and(off)}.` : "Less Usage wasn't on in any other app.");
  }

  /**
   * Self-host: the customer's own Anthropic, OpenAI or Google key, kept only in
   * this computer's Less Usage settings file (readable by this user only). It
   * covers every app Less Usage is on for, on this computer.
   */
  private async ownKey(): Promise<void> {
    const key = await vscode.window.showInputBox({
      title: "Less Usage: your own AI provider key",
      prompt: "Paste an Anthropic, OpenAI or Google (Gemini) API key. It stays on this computer; files then go straight to that provider, who bills you for the AI work.",
      password: true,
      ignoreFocusOut: true,
      validateInput: (v) => (!v.trim() || providerForKey(v) ? null : "That doesn't look like an Anthropic (sk-ant-…), OpenAI (sk-…) or Google (AIza…) key."),
    });
    if (!key?.trim()) return;
    const provider = providerForKey(key)!;
    updateConfig({ provider_key: key.trim() });
    forgetLicense();
    const pick = await vscode.window.showInformationMessage(
      `Less Usage will now use your own ${PROVIDER_NAMES[provider]} key on this computer. Files go straight to ${PROVIDER_NAMES[provider]}; Less Usage only checks once a day that your account is active.`,
      "Open the Your own AI key page",
    );
    if (pick) void vscode.env.openExternal(vscode.Uri.parse(`${SITE}/app/selfhost.html`));
  }

  private async forgetOwnKey(): Promise<void> {
    updateConfig({ provider_key: null });
    forgetLicense();
    void vscode.window.showInformationMessage("Your own AI key was removed from this computer. Less Usage goes back to using your prepaid credit.");
  }

  private async menu(): Promise<void> {
    const on = !!readConfig().apiKey;
    const items: Array<vscode.QuickPickItem & { run: () => unknown }> = [];
    if (!on) items.push({ label: "$(plug) Connect Less Usage", detail: "Opens your browser to approve this computer. Nothing to copy.", run: () => this.connect() });
    else {
      const apps = otherApps();
      items.push({ label: "$(check) Less Usage is on", detail: `For ${listLabels(this.consent.filter((id) => apps.includes(id)))}.`, run: () => undefined });
      const missing = apps.filter((id) => !this.consent.includes(id));
      if (missing.length) items.push({ label: `$(add) Turn on for ${and(missing.map((id) => APP_LABELS[id]))}`, run: () => this.applyApps(missing, true) });
    }
    if (readConfig().providerKey) items.push({ label: "$(key) Stop using my own AI key", detail: "Go back to prepaid credit.", run: () => this.forgetOwnKey() });
    else items.push({ label: "$(key) Use my own AI key", detail: "Files go straight to your AI provider, who bills you. Instead of prepaid credit.", run: () => this.ownKey() });
    items.push({ label: "$(link-external) Open my Less Usage account", detail: "Usage, credit, AI model and access keys.", run: () => vscode.env.openExternal(vscode.Uri.parse(`${SITE}/app/`)) });
    if (this.consent.length) items.push({ label: "$(circle-slash) Turn off Less Usage in other apps", run: () => this.turnOffOtherApps() });
    const pick = await vscode.window.showQuickPick(items, { title: "Less Usage" });
    await pick?.run();
  }
}

function describe(r: AppResult): string {
  return `${r.label} (${r.message ?? "unknown problem"})`;
}

export function activate(context: vscode.ExtensionContext): void {
  const ext = new Extension(context);
  void ext.start();
}

export function deactivate(): void {}

