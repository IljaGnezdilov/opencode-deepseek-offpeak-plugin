import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { deflateRawSync } from "node:zlib";

export const REPO_ROOT = path.resolve(fileURLToPath(new URL("..", import.meta.url)));

const PACKAGE_PREFIX = "deepseek-off-peak";
const REQUIRED_ROOT_FILES = ["package.json", "LICENSE", "README.md", "README.ru.md"];
const REQUIRED_PLUGIN_TOML = "gui/plugin.toml";
const DEV_GUI_FILES = new Set(["tsconfig.json"]);
const SKIPPED_GUI_NAMES = new Set(["node_modules", ".DS_Store", "Thumbs.db"]);

const CRC_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i += 1) {
  let c = i;
  for (let k = 0; k < 8; k += 1) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC_TABLE[i] = c >>> 0;
}

export function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) {
    c = CRC_TABLE[(c ^ b) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function readTomlField(source, field) {
  const match = source.match(new RegExp(`^\\s*${field}\\s*=\\s*"([^"]+)"`, "m"));
  return match ? match[1] : null;
}

function readPluginToml(root) {
  const source = fs.readFileSync(path.join(root, REQUIRED_PLUGIN_TOML), "utf8");
  const id = readTomlField(source, "id");
  const version = readTomlField(source, "version");
  const entry = readTomlField(source, "entry");
  const missing = [];
  if (!id) missing.push("id");
  if (!version) missing.push("version");
  if (!entry) missing.push("entry");
  if (missing.length > 0) {
    throw new Error(`${REQUIRED_PLUGIN_TOML} is missing fields: ${missing.join(", ")}`);
  }
  return { id, version, entry };
}

function readPackageJson(root) {
  const raw = fs.readFileSync(path.join(root, "package.json"), "utf8");
  let pkg;
  try {
    pkg = JSON.parse(raw);
  } catch (err) {
    throw new Error(`package.json is not valid JSON: ${err.message}`);
  }
  if (pkg.exports?.["./gui-experimental"] !== "./gui/plugin.toml") {
    throw new Error(
      'package.json must export "./gui-experimental" -> "./gui/plugin.toml"',
    );
  }
  if (typeof pkg.version !== "string" || pkg.version.length === 0) {
    throw new Error("package.json is missing a version");
  }
  return pkg;
}

function collectGuiEntries(root) {
  const entries = [];

  function walk(dir, relPosix) {
    const dirents = fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const dirent of dirents) {
      const rel = relPosix ? `${relPosix}/${dirent.name}` : dirent.name;
      if (dirent.isSymbolicLink()) {
        throw new Error(`symlink is not supported: gui/${rel}`);
      }
      if (SKIPPED_GUI_NAMES.has(dirent.name) || dirent.name.startsWith(".")) {
        continue;
      }
      if (dirent.isDirectory()) {
        walk(path.join(dir, dirent.name), rel);
      } else if (dirent.isFile()) {
        if (DEV_GUI_FILES.has(rel)) {
          continue;
        }
        entries.push({
          name: `${PACKAGE_PREFIX}/gui/${rel}`,
          data: fs.readFileSync(path.join(dir, dirent.name)),
          source: `gui/${rel}`,
        });
      } else {
        throw new Error(`unexpected entry type: gui/${rel}`);
      }
    }
  }

  walk(path.join(root, "gui"), "");
  return entries;
}

export function collectEntries(root = REPO_ROOT) {
  const missing = [];
  let pluginTomlIsFile = false;
  for (const rel of [...REQUIRED_ROOT_FILES, REQUIRED_PLUGIN_TOML]) {
    const target = path.join(root, rel);
    if (!fs.existsSync(target)) {
      missing.push(rel);
    } else if (!fs.statSync(target).isFile()) {
      missing.push(`${rel} (not a file)`);
    } else if (rel === REQUIRED_PLUGIN_TOML) {
      pluginTomlIsFile = true;
    }
  }

  let pluginToml = null;
  if (pluginTomlIsFile) {
    pluginToml = readPluginToml(root);
    const entryRel = `gui/${pluginToml.entry}`;
    const entryPath = path.join(root, entryRel);
    if (!fs.existsSync(entryPath)) {
      missing.push(entryRel);
    } else if (!fs.statSync(entryPath).isFile()) {
      throw new Error(`entry ${entryRel} must be a file`);
    }
  }
  if (missing.length > 0) {
    throw new Error(`missing required files: ${missing.join(", ")}`);
  }

  const pkg = readPackageJson(root);
  if (pkg.version !== pluginToml.version) {
    throw new Error(
      `version mismatch: package.json has "${pkg.version}" but ${REQUIRED_PLUGIN_TOML} has "${pluginToml.version}"`,
    );
  }

  const entries = [];
  for (const rel of REQUIRED_ROOT_FILES) {
    entries.push({
      name: `${PACKAGE_PREFIX}/${rel}`,
      data: fs.readFileSync(path.join(root, rel)),
      source: rel,
    });
  }
  entries.push(...collectGuiEntries(root));

  entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  return { version: pkg.version, entries };
}

function assertZip64(condition, what) {
  if (!condition) {
    throw new Error(`zip64 is not supported: ${what}`);
  }
}

export function createZip(entries) {
  const count = entries.length;
  assertZip64(count < 0xffff, "too many entries");
  const chunks = [];
  const central = [];
  let offset = 0;

  for (const { name, data } of entries) {
    if (!/^[\x20-\x7e]+$/.test(name)) {
      throw new Error(`zip entry name must be ASCII: ${JSON.stringify(name)}`);
    }
    if (name.endsWith("/")) {
      throw new Error(`directory entries are not supported: ${name}`);
    }
    const nameBuf = Buffer.from(name, "utf8");
    assertZip64(nameBuf.length <= 0xffff, `name is too long: ${name}`);
    assertZip64(data.length < 0xffffffff, `entry is too large: ${name}`);
    assertZip64(offset < 0xffffffff, "offset exceeds 4 GiB");

    const comp = deflateRawSync(data, { level: 9 });
    assertZip64(comp.length < 0xffffffff, `compressed entry is too large: ${name}`);
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(0, 10);
    local.writeUInt16LE(0x0021, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);

    chunks.push(local, nameBuf, comp);
    central.push({ nameBuf, offset, crc, compSize: comp.length, size: data.length });
    offset += 30 + nameBuf.length + comp.length;
  }

  const cdOffset = offset;
  assertZip64(cdOffset < 0xffffffff, "central directory offset exceeds 4 GiB");
  for (const entry of central) {
    const cd = Buffer.alloc(46);
    cd.writeUInt32LE(0x02014b50, 0);
    cd.writeUInt16LE(20, 4);
    cd.writeUInt16LE(20, 6);
    cd.writeUInt16LE(0, 8);
    cd.writeUInt16LE(8, 10);
    cd.writeUInt16LE(0, 12);
    cd.writeUInt16LE(0x0021, 14);
    cd.writeUInt32LE(entry.crc, 16);
    cd.writeUInt32LE(entry.compSize, 20);
    cd.writeUInt32LE(entry.size, 24);
    cd.writeUInt16LE(entry.nameBuf.length, 28);
    cd.writeUInt16LE(0, 30);
    cd.writeUInt16LE(0, 32);
    cd.writeUInt16LE(0, 34);
    cd.writeUInt16LE(0, 36);
    cd.writeUInt32LE(0, 38);
    cd.writeUInt32LE(entry.offset, 42);
    chunks.push(cd, entry.nameBuf);
    offset += 46 + entry.nameBuf.length;
  }

  const cdSize = offset - cdOffset;
  assertZip64(cdSize < 0xffffffff, "central directory size exceeds 4 GiB");
  assertZip64(offset < 0xffffffff, "archive size exceeds 4 GiB");

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(count, 8);
  eocd.writeUInt16LE(count, 10);
  eocd.writeUInt32LE(cdSize, 12);
  eocd.writeUInt32LE(cdOffset, 16);
  eocd.writeUInt16LE(0, 20);
  chunks.push(eocd);

  return Buffer.concat(chunks);
}

export function buildZip({ root = REPO_ROOT, outPath } = {}) {
  const { version, entries } = collectEntries(root);
  const zip = createZip(entries);
  const target = outPath ?? path.join(root, "dist", `${PACKAGE_PREFIX}-${version}.zip`);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  const tmpPath = `${target}.tmp`;
  try {
    fs.writeFileSync(tmpPath, zip);
    fs.renameSync(tmpPath, target);
  } finally {
    fs.rmSync(tmpPath, { force: true });
  }
  return {
    outPath: target,
    version,
    files: entries.map((entry) => entry.name),
    bytes: zip.length,
  };
}

function main() {
  try {
    const result = buildZip();
    console.log(
      `pack: ${path.relative(process.cwd(), result.outPath)} (${result.version}) - ${result.files.length} files, ${result.bytes} bytes`,
    );
  } catch (err) {
    console.error(`pack: ${err.message}`);
    process.exitCode = 1;
  }
}

const isMain =
  !!process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href.toLowerCase() === import.meta.url.toLowerCase();
if (isMain) main();
