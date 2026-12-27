// Shareable entry point outside the signed-in /player subtree. Both routes
// render the same static shell and all private reads still require a session.
export { default, metadata } from "../player/compare/page";
