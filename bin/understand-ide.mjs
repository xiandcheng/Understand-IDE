#!/usr/bin/env node
// CLI defaults: launch the caller's directory on an available loopback port.
if (!process.argv.includes("--port")) process.argv.push("--port","0");
if (!process.argv.includes("--no-open")) process.argv.push("--open");
process.argv.push("--token");
await import("./launch.mjs");

