#!/usr/bin/env node

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { version } = JSON.parse(
  fs.readFileSync(path.join(rootDir, "package.json"), "utf8")
);

if (!/^\d+\.\d+\.\d+$/.test(version)) {
  throw new Error(`Invalid package.json version: '${version}'`);
}

function updateFile(relPath, pattern, replacer) {
  const fullPath = path.join(rootDir, relPath);
  const content = fs.readFileSync(fullPath, "utf8");
  let count = 0;
  const next = content.replace(pattern, (...args) => {
    count += 1;
    return replacer(...args);
  });
  if (count !== 1) {
    throw new Error(`Expected 1 match in ${relPath}, found ${count}.`);
  }
  fs.writeFileSync(fullPath, next, "utf8");
}

updateFile(
  "src-tauri/tauri.conf.json",
  /^(\s*"version":\s*)"\d+\.\d+\.\d+"/m,
  (_, p1) => `${p1}"${version}"`
);

updateFile(
  "src-tauri/Cargo.toml",
  /(\[package\][\s\S]*?^version\s*=\s*)"\d+\.\d+\.\d+"/m,
  (_, p1) => `${p1}"${version}"`
);

updateFile(
  "src-tauri/Cargo.lock",
  /(\[\[package\]\]\r?\nname = "di2-to-rouvy"\r?\nversion = )"\d+\.\d+\.\d+"/,
  (_, p1) => `${p1}"${version}"`
);

console.log(`Synced Tauri/Rust files to version ${version}`);
