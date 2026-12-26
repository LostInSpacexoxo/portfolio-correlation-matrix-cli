#!/usr/bin/env node
import { run } from "./command.js";

try {
  const output = await run(process.argv.slice(2));
  if (output) console.log(output);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Analysis failed");
  process.exitCode = 1;
}
