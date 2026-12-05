// The benchmark's fixed tasks: real questions a coding agent asks about real
// open-source code, plus a few routine files to write. The code comes from the
// npm registry at pinned versions, so anyone can repeat the run.
//
// Each task has checks on the answer, so the benchmark reports whether the
// answers were right, not only how many tokens they saved:
//   all:  every one of these must appear (case-insensitive)
//   some: at least `min` of these must appear

export const PACKAGES = [
  { name: "express", version: "5.1.0", label: "Express (web framework)" },
  { name: "commander", version: "14.0.0", label: "Commander (command-line toolkit)" },
  { name: "axios", version: "1.10.0", label: "Axios (HTTP client)" },
];

export const READS = [
  // Express
  {
    id: "express-defaults",
    files: ["express/lib/application.js"],
    question: "Which settings does the default configuration set, and to what values?",
    check: { some: ["x-powered-by", "etag", "weak", "trust proxy", "subdomain offset", "query parser", "jsonp callback name", "views"], min: 6 },
  },
  {
    id: "express-listen",
    files: ["express/lib/application.js"],
    question: "What does app.listen() do, and what does it return?",
    check: { all: ["createServer"], some: ["server.listen", "returns the server", "http.Server", "server"], min: 1 },
  },
  {
    id: "express-mount",
    files: ["express/lib/application.js"],
    question: "When another Express app is passed to app.use(), what happens? Which properties are set and which event is emitted?",
    check: { all: ["mountpath", "parent", "mount"] },
  },
  {
    id: "express-send-etag",
    files: ["express/lib/response.js"],
    question: "In res.send, when is an ETag generated, and when is Content-Length calculated without one?",
    check: { all: ["etag"], some: ["etag fn", "1000", "content-length"], min: 2 },
  },
  {
    id: "express-redirect",
    files: ["express/lib/response.js"],
    question: "What status code does res.redirect use by default, and what body does it send for HTML and plain-text clients?",
    check: { all: ["302"], some: ["redirecting to", "html", "text"], min: 2 },
  },
  {
    id: "express-clearcookie",
    files: ["express/lib/response.js"],
    question: "How does res.clearCookie make the browser delete a cookie, and what does it do with a maxAge option?",
    check: { all: ["expires"], some: ["maxAge", "new Date(1)", "past", "1970"], min: 2 },
  },
  {
    id: "express-both",
    files: ["express/lib/application.js", "express/lib/response.js"],
    question: "List every method these two files add to the app and to the response objects, as two lists.",
    check: { some: ["app.use", "app.listen", "app.render", "app.engine", "res.send", "res.json", "res.redirect", "res.cookie", "res.download", "res.format"], min: 9 },
  },
  // Commander
  {
    id: "commander-env",
    files: ["commander/lib/command.js"],
    question: "How are option values read from environment variables, and when does an environment variable NOT override a value?",
    check: { all: ["envVar"], some: ["default", "config", "env", "cli", "command line", "priority"], min: 3 },
  },
  {
    id: "commander-exit",
    files: ["commander/lib/command.js"],
    question: "How does exitOverride change what happens when the program would exit?",
    check: { all: ["CommanderError"], some: ["process.exit", "callback", "throw", "_exitCallback"], min: 2 },
  },
  {
    id: "commander-unknown",
    files: ["commander/lib/command.js"],
    question: "When a user types an unknown option, how does Commander suggest a similar one?",
    check: { all: ["suggestSimilar"], some: ["unknownOption", "candidate", "did you mean"], min: 1 },
  },
  {
    id: "commander-methods",
    files: ["commander/lib/command.js"],
    question: "List the public methods for configuring how options are parsed and stored (not the private ones starting with an underscore), with their line numbers.",
    check: { some: ["storeOptionsAsProperties", "passThroughOptions", "enablePositionalOptions", "allowUnknownOption", "allowExcessArguments", "combineFlagAndOptionalValue"], min: 4 },
  },
  {
    id: "commander-help-extra",
    files: ["commander/lib/help.js"],
    question: "What extra details does the help text add after an option's description?",
    check: { some: ["choices", "default", "preset", "env"], min: 4 },
  },
  {
    id: "commander-help-sort",
    files: ["commander/lib/help.js"],
    question: "How are options sorted in the help when sorting is turned on?",
    check: { some: ["compareOptions", "short", "long", "localeCompare", "sortOptions"], min: 2 },
  },
  // Axios
  {
    id: "axios-decompress",
    files: ["axios/lib/adapters/http.js"],
    question: "Which response content encodings does the Node HTTP adapter decompress, and how can that be switched off?",
    check: { all: ["gzip", "deflate", "br", "decompress"] },
  },
  {
    id: "axios-limits",
    files: ["axios/lib/adapters/http.js"],
    question: "How are maxContentLength, maxBodyLength and maxRedirects enforced?",
    check: { all: ["maxContentLength", "maxBodyLength", "maxRedirects"] },
  },
  {
    id: "axios-proxy",
    files: ["axios/lib/adapters/http.js"],
    question: "How is the proxy chosen for a request, and how are proxy credentials sent?",
    check: { some: ["proxy-from-env", "getProxyForUrl", "Proxy-Authorization", "base64", "username", "beforeRedirect"], min: 3 },
  },
  {
    id: "axios-merge",
    files: ["axios/lib/utils.js"],
    question: "How does utils.merge combine objects? What happens to nested plain objects and to arrays, and what does the caseless option do?",
    check: { all: ["caseless"], some: ["slice", "copy", "recursive", "findKey", "plain object"], min: 2 },
  },
  {
    id: "axios-type-checks",
    files: ["axios/lib/utils.js"],
    question: "List the type-checking helpers this file defines (isString, isFormData and so on).",
    check: { some: ["isString", "isNumber", "isPlainObject", "isFormData", "isBlob", "isStream", "isArrayBuffer", "isURLSearchParams", "isDate", "isFile"], min: 8 },
  },
];

// Routine files written by the smaller model, following a reference file.
export const WRITES = [
  {
    id: "express-router-test",
    reference: "express/lib/application.js",
    target: "test/app.settings.test.js",
    spec: "Write a Node test file (node:test and node:assert) that checks app.enable, app.disable, app.enabled and app.disabled on a new express() app, one test each. Require express from '../'.",
    check: { all: ["node:test", "enable", "disable", "enabled", "disabled", "require("] },
  },
  {
    id: "commander-example",
    reference: "commander/lib/help.js",
    target: "examples/sorted-help.js",
    spec: "Write a small example program using commander that sets up three options and turns on sorted options in help via configureHelp({ sortOptions: true }). Require commander with require('commander').",
    check: { all: ["configureHelp", "sortOptions", "option("] },
  },
  {
    id: "axios-helper",
    reference: "axios/lib/utils.js",
    target: "lib/helpers/isNonEmptyString.js",
    spec: "Write a helper module in the same style as this file that exports a default function isNonEmptyString(value): true for strings with at least one non-whitespace character. Import utils from '../utils.js' and use utils.isString.",
    check: { all: ["isNonEmptyString", "utils.isString", "export default"] },
  },
];
