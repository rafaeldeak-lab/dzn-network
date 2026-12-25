import { createRequire } from "node:module";
// tsx does not bundle CSS Modules when rendering isolated React components in Node.
createRequire(import.meta.url).extensions[".css"] = () => {};
