/**
 * Runs once when the extension is uninstalled (VS Code's "vscode:uninstall"
 * hook, with plain Node): takes Less Usage out of the other apps' settings.
 * The access key stays, so other Less Usage tools on this computer keep working;
 * it can be switched off on the Access keys page.
 */
import { disconnectApps } from "../../node/src/apps";

try {
  disconnectApps();
} catch {
  /* nothing to undo */
}
