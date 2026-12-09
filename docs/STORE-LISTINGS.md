# Store listings

Customers can already install everything without a store. The console's **Get Less Usage** page offers the
Claude desktop add-on and the editor extension as downloads, and Claude Code as a one-line command. A store
listing only makes Less Usage easier to find. Each store needs an account in the owner's name, so these steps
are the owner's.

Checked against each store's own documentation on 2026-12-09.

## 1. VS Code Marketplace (VS Code)

Free. Needs a Microsoft account.

1. **Marketplace:** open `https://marketplace.visualstudio.com/manage`, sign in, and create a publisher with the
   ID **`lessusage`**. The ID must be exactly this, because the extension's manifest names it.
2. **Download** `https://lessusage.netlify.app/downloads/less-usage.vsix`.
3. **Marketplace:** **New extension → Visual Studio Code**, upload the file. Microsoft scans it, then lists it,
   usually within minutes.

Everything shown on the listing (name, description, icon, readme, categories) comes from inside the file.

## 2. Open VSX (Cursor, Windsurf, VSCodium and other VS Code-based editors)

Free. Needs an Eclipse Foundation account, made with GitHub.

1. **Open VSX:** open `https://open-vsx.org`, click **Log in** (with GitHub).
2. **Open VSX → your profile:** click **Log in with Eclipse**, create the Eclipse account if asked, then sign the
   **Open VSX Publisher Agreement** on the same profile page.
3. **Open VSX → Settings → Namespaces:** create **`lessusage`**.
4. **Open VSX → Settings → Extensions:** upload the same `less-usage.vsix`.

## 3. Claude's directory

Claude's directory no longer accepts desktop add-ons (`.mcpb` files). The add-on stays a direct download, which
Claude desktop still installs with a double-click. The directory takes two other kinds of listing, both
submitted at `https://claude.ai/directory/manage` from a paid Claude plan:

- **The GitHub connector, as an "MCP connector".** Ready from our side: it runs at
  `https://lessusage.netlify.app/mcp` with its own sign-in (OAuth), and every tool has a title and a read-only
  marker, as the directory requires. Before submitting, the GitHub App must be set up and the connector switched
  on (Admin → Features), and the privacy policy published. The form asks for:

  | Field | Text to use |
  | --- | --- |
  | Server name | Less Usage |
  | One-liner | Ask about a GitHub repository without filling your chat: a cheaper model reads the files and Claude gets only the answer. |
  | Description | Less Usage lets Claude answer questions about your GitHub repositories without reading whole files into the chat. You share repositories with Less Usage through GitHub; when you ask about them, a cheaper AI model reads the files and Claude gets a short answer with file and line numbers. Your chats stay short, so you use less of your plan. Less Usage keeps no copy of your files or of what was asked: only sizes and cost are recorded. Reading is paid from your Less Usage prepaid credit. |
  | Categories | Developer tools, Productivity |
  | Documentation URL | `https://lessusage.netlify.app/app/help.html` |
  | Privacy policy URL | `https://lessusage.netlify.app/p/privacy-policy` (once published) |
  | Support contact | The support email the owner chooses |
  | Icon | `client/claude-desktop/icon.png` |

- **The Claude Code plugin, as a "plugin bundle".** The directory reads it from a GitHub repository that must be
  public before the listing goes live. This repository is private and holds the whole service, so the plugin
  (`client/plugin` and `client/.claude-plugin`) would need its own public repository. That is the owner's
  decision. Until then, Claude Code users install with the one-line command.

## What the owner decides

- Which support email to show on listings.
- Whether to make a public repository for the Claude Code plugin.
- Publishing the privacy policy (Website pages in the control panel), after its `[TO CONFIRM]` gaps are filled.
