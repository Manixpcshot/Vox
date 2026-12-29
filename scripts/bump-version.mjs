#!/usr/bin/env node
// Bumps the version in every place Vox keeps one.
// Usage: node scripts/bump-version.mjs patch|minor|major|x.y.z
import { readFileSync, writeFileSync } from "node:fs";

const bump = process.argv[2] ?? "patch";
const read = (p) => readFileSync(p, "utf8");
const pkg = JSON.parse(read("package.json"));

function nextVersion(current, kind) {
  if (/^\d+\.\d+\.\d+$/.test(kind)) return kind;
  const [major, minor, patch] = current.split(".").map(Number);
  if (kind === "major") return `${major + 1}.0.0`;
  if (kind === "minor") return `${major}.${minor + 1}.0`;
  return `${major}.${minor}.${patch + 1}`;
}

const version = nextVersion(pkg.version, bump);

pkg.version = version;
writeFileSync("package.json", `${JSON.stringify(pkg, null, 2)}\n`);

const confPath = "src-tauri/tauri.conf.json";
const conf = JSON.parse(read(confPath));
conf.version = version;
writeFileSync(confPath, `${JSON.stringify(conf, null, 2)}\n`);

const cargoPath = "src-tauri/Cargo.toml";
const cargo = read(cargoPath).replace(/^version = "[^"]+"/m, `version = "${version}"`);
writeFileSync(cargoPath, cargo);

console.log(version);
