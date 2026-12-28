#!/usr/bin/env node
import { run } from "./cli.ts";

process.exitCode = await run(process.argv.slice(2), {
  cwd: process.cwd(),
  out: console.log,
  err: console.error,
  color: Boolean(process.stdout.isTTY) && !process.env.NO_COLOR,
});
