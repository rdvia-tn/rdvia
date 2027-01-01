#!/usr/bin/env node
// Shortens every email address in what it reads: `owner@example.com` becomes `ow***@***`. platform-admin.yml passes the
// whole output of its command through it, error messages included, because Actions logs are public with the repository.
//   node infra/scripts/redact-emails.mjs < out.txt
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const ADDRESS = /([^\s@<>(),;:"]{1,2})[^\s@<>(),;:"]*@[^\s<>(),;:"]+/g;

/** @param {string} text */
export function redactEmails(text) {
  return text.replace(ADDRESS, "$1***@***");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.stdout.write(redactEmails(readFileSync(0, "utf8")));
