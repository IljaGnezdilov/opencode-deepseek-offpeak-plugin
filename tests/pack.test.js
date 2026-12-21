"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { pathToFileURL } = require("node:url");
const { inflateRawSync } = require("node:zlib");

const REPO_ROOT = path.join(__dirname, "..");
const PREFIX = "deepseek-off-peak/";
const SKIPPED_GUI_NAMES = new Set(["node_modules", ".DS_Store", "Thumbs.db"]);
const packPromise = import(pathToFileURL(path.join(REPO_ROOT, "scripts", "pack.mjs")).href);

function testCrc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i += 1) {
    c ^= buf[i];
    for (let k = 0; k < 8; k += 1) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deepseek-pack-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/**
 * Minimal independent zip reader used to verify the archive produced by the packer.
 *
 * @param {Buffer} buf
 * @returns {Array<object>}
 */
function readZip(buf) {
  const eocdSig = Buffer.from("PK\x05\x06", "latin1");
  const pos = buf.lastIndexOf(eocdSig);
  assert.notEqual(pos, -1, "EOCD signature not found");
  assert.equal(pos, buf.length - 22, "EOCD must be the last 22 bytes");

  const totalEntries = buf.readUInt16LE(pos + 10);
  const cdSize = buf.readUInt32LE(pos + 12);
  const cdOffset = buf.readUInt32LE(pos + 16);
  assert.equal(cdOffset + cdSize, pos, "central directory must end at EOCD");

  const entries = [];
  let offset = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    assert.equal(buf.readUInt32LE(offset), 0x02014b50, "central directory signature");
    const versionMadeBy = buf.readUInt16LE(offset + 4);
    const versionNeeded = buf.readUInt16LE(offset + 6);
    const flags = buf.readUInt16LE(offset + 8);
    const method = buf.readUInt16LE(offset + 10);
    const modTime = buf.readUInt16LE(offset + 12);
    const modDate = buf.readUInt16LE(offset + 14);
    const crc = buf.readUInt32LE(offset + 16);
    const compSize = buf.readUInt32LE(offset + 20);
    const size = buf.readUInt32LE(offset + 24);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf.subarray(offset + 46, offset + 46 + nameLen).toString("utf8");
    offset += 46 + nameLen + extraLen + commentLen;

    assert.equal(buf.readUInt32LE(localOffset), 0x04034b50, "local header signature");
    assert.equal(buf.readUInt32LE(localOffset + 14), crc, `local crc mismatch for ${name}`);
    assert.equal(buf.readUInt32LE(localOffset + 18), compSize, `local compSize mismatch for ${name}`);
    assert.equal(buf.readUInt32LE(localOffset + 22), size, `local size mismatch for ${name}`);
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const comp = buf.subarray(dataStart, dataStart + compSize);
    const data = method === 8 ? inflateRawSync(comp) : Buffer.from(comp);
    entries.push({
      name,
      method,
      flags,
      crc,
      compSize,
      size,
      data,
      localOffset,
      versionMadeBy,
      versionNeeded,
      extraLen,
      commentLen,
      localExtraLen,
      modDate,
      modTime,
    });
  }
  return entries;
}

const FIXTURE_FILES = {
  "package.json": JSON.stringify(
    {
      name: "fixture-plugin",
      version: "1.0.0",
      exports: { "./gui-experimental": "./gui/plugin.toml" },
    },
    null,
    2,
  ),
  "gui/plugin.toml": 'id = "fixture"\nversion = "1.0.0"\nentry = "init.js"\n',
  "gui/init.js": '"use strict";\n',
  LICENSE: "MIT\n",
  "README.md": "# Fixture\n",
  "README.ru.md": "# Fixture RU\n",
};

function makeFixture(t, mutate) {
  const dir = makeTempDir(t);
  for (const [rel, content] of Object.entries(FIXTURE_FILES)) {
    const target = path.join(dir, ...rel.split("/"));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  if (mutate) {
    mutate(dir);
  }
  return dir;
}

function listGuiFiles(dir, relPosix) {
  const out = [];
  for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
    if (SKIPPED_GUI_NAMES.has(dirent.name) || dirent.name.startsWith(".")) {
      continue;
    }
    const rel = relPosix ? `${relPosix}/${dirent.name}` : dirent.name;
    if (dirent.isDirectory()) {
      out.push(...listGuiFiles(path.join(dir, dirent.name), rel));
    } else {
      out.push(`${PREFIX}gui/${rel}`);
    }
  }
  return out.filter((name) => name !== `${PREFIX}gui/tsconfig.json`);
}

async function buildRepoZip(t) {
  const pack = await packPromise;
  const tmp = makeTempDir(t);
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"));
  const outPath = path.join(tmp, `deepseek-off-peak-${pkg.version}.zip`);
  const result = pack.buildZip({ root: REPO_ROOT, outPath });
  const buf = fs.readFileSync(outPath);
  return { result, buf, entries: readZip(buf), pkg };
}

test("pack: real repo zip has the exact manifest", async (t) => {
  const { result, entries, pkg } = await buildRepoZip(t);
  const names = entries.map((entry) => entry.name);
  const expected = ["package.json", "LICENSE", "README.md", "README.ru.md"]
    .map((rel) => `${PREFIX}${rel}`)
    .concat(listGuiFiles(path.join(REPO_ROOT, "gui"), ""))
    .sort();
  assert.deepEqual(names, expected);

  for (const name of names) {
    assert.match(name, /^[\x20-\x7e]+$/);
    assert.ok(name.startsWith(PREFIX), name);
    for (const forbidden of [
      "tests/",
      "fixtures/",
      "node_modules",
      "tsconfig.json",
      "package-lock.json",
      "artifacts/",
      ".idea/",
      "scripts/",
    ]) {
      assert.ok(!name.includes(forbidden), `unexpected ${forbidden} in ${name}`);
    }
  }

  assert.equal(result.version, pkg.version);
  assert.equal(path.basename(result.outPath), `deepseek-off-peak-${pkg.version}.zip`);
});

test("pack: every entry round-trips byte-for-byte", async (t) => {
  const { entries } = await buildRepoZip(t);
  assert.ok(entries.length > 0);
  for (const entry of entries) {
    const rel = entry.name.slice(PREFIX.length);
    const original = fs.readFileSync(path.join(REPO_ROOT, ...rel.split("/")));
    assert.ok(entry.data.equals(original), `${entry.name} differs from ${rel}`);
    assert.equal(entry.crc, testCrc32(entry.data), `crc mismatch for ${entry.name}`);
    assert.equal(entry.size, entry.data.length);
    assert.equal(entry.method, 8);
    assert.equal(entry.flags, 0);
    assert.equal(entry.versionNeeded, 20);
    assert.equal(entry.modDate, 0x0021);
    assert.equal(entry.modTime, 0);
  }
});

test("pack: archive structure is valid", async (t) => {
  const { buf, entries } = await buildRepoZip(t);
  const pos = buf.lastIndexOf(Buffer.from("PK\x05\x06", "latin1"));
  assert.equal(pos, buf.length - 22);
  assert.equal(buf.readUInt16LE(pos + 4), 0);
  assert.equal(buf.readUInt16LE(pos + 6), 0);
  assert.equal(buf.readUInt16LE(pos + 8), entries.length);
  assert.equal(buf.readUInt16LE(pos + 10), entries.length);
  assert.equal(buf.readUInt16LE(pos + 20), 0, "archive comment must be empty");
  const cdSize = buf.readUInt32LE(pos + 12);
  const cdOffset = buf.readUInt32LE(pos + 16);
  assert.equal(cdOffset + cdSize, pos);

  const names = entries.map((entry) => entry.name);
  assert.equal(new Set(names).size, names.length, "duplicate names");
  for (let i = 1; i < entries.length; i += 1) {
    assert.ok(
      entries[i].localOffset > entries[i - 1].localOffset,
      "local header offsets must strictly increase",
    );
  }
  assert.deepEqual(names, [...names].sort(), "entries must be sorted");
  assert.ok(names.every((name) => !name.endsWith("/")), "directory entries are not allowed");
  for (const entry of entries) {
    assert.equal(entry.versionMadeBy, 20, `${entry.name}: versionMadeBy`);
    assert.equal(entry.extraLen, 0, `${entry.name}: central extraLen`);
    assert.equal(entry.localExtraLen, 0, `${entry.name}: local extraLen`);
    assert.equal(entry.commentLen, 0, `${entry.name}: commentLen`);
  }
});

test("pack: host discovery contract is satisfied inside the zip", async (t) => {
  const { entries } = await buildRepoZip(t);
  const byName = new Map(entries.map((entry) => [entry.name, entry]));

  const pkgEntry = byName.get(`${PREFIX}package.json`);
  assert.ok(pkgEntry, "package.json missing");
  const pkg = JSON.parse(pkgEntry.data.toString("utf8"));
  assert.equal(pkg.exports["./gui-experimental"], "./gui/plugin.toml");

  const tomlEntry = byName.get(`${PREFIX}gui/plugin.toml`);
  assert.ok(tomlEntry, "gui/plugin.toml missing");
  const entryMatch = tomlEntry.data.toString("utf8").match(/^\s*entry\s*=\s*"([^"]+)"/m);
  assert.ok(entryMatch, "entry field not found in plugin.toml");
  assert.ok(byName.has(`${PREFIX}gui/${entryMatch[1]}`), "entry module missing from archive");

  const guiScripts = entries.filter((entry) => /^deepseek-off-peak\/gui\/[^/]+\.js$/.test(entry.name));
  assert.ok(guiScripts.length > 0);
  for (const script of guiScripts) {
    const source = script.data.toString("utf8");
    for (const match of source.matchAll(/require\(\s*["'](\.\.?\/[^"']+)["']\s*\)/g)) {
      const resolved = path.posix.normalize(
        path.posix.join(path.posix.dirname(script.name), match[1]),
      );
      const candidates = [resolved, `${resolved}.js`, `${resolved}.json`, `${resolved}/index.js`];
      assert.ok(
        candidates.some((candidate) => byName.has(candidate)),
        `${script.name} requires missing module ${match[1]}`,
      );
    }
  }

  const guiJson = entries.filter((entry) => /^deepseek-off-peak\/gui\/.*\.json$/.test(entry.name));
  assert.ok(guiJson.length > 0);
  for (const entry of guiJson) {
    JSON.parse(entry.data.toString("utf8"));
  }
});

test("pack: build is deterministic", async (t) => {
  const pack = await packPromise;
  const tmp = makeTempDir(t);
  const first = path.join(tmp, "first.zip");
  const second = path.join(tmp, "second.zip");
  pack.buildZip({ root: REPO_ROOT, outPath: first });
  pack.buildZip({ root: REPO_ROOT, outPath: second });
  assert.equal(Buffer.compare(fs.readFileSync(first), fs.readFileSync(second)), 0);
});

test("pack: version mismatch throws and writes nothing", async (t) => {
  const pack = await packPromise;
  const dir = makeFixture(t, (root) => {
    fs.writeFileSync(
      path.join(root, "gui", "plugin.toml"),
      'id = "fixture"\nversion = "0.9.0"\nentry = "init.js"\n',
    );
  });
  const out = path.join(dir, "dist", "out.zip");
  assert.throws(
    () => pack.buildZip({ root: dir, outPath: out }),
    (err) => {
      assert.match(err.message, /version/i);
      assert.match(err.message, /1\.0\.0/);
      assert.match(err.message, /0\.9\.0/);
      return true;
    },
  );
  assert.equal(fs.existsSync(out), false);
  assert.equal(fs.existsSync(path.dirname(out)), false);
});

test("pack: missing required root file throws and writes nothing", async (t) => {
  const pack = await packPromise;
  for (const rel of ["package.json", "LICENSE", "README.md", "README.ru.md"]) {
    const dir = makeFixture(t, (root) => fs.rmSync(path.join(root, rel)));
    const out = path.join(dir, "dist", "out.zip");
    assert.throws(
      () => pack.buildZip({ root: dir, outPath: out }),
      (err) => {
        assert.ok(err.message.includes(rel), `expected ${rel} in error: ${err.message}`);
        return true;
      },
      rel,
    );
    assert.equal(fs.existsSync(out), false, `${rel}: archive must not be created`);
  }
});

test("pack: missing or wrong gui-experimental export throws", async (t) => {
  const pack = await packPromise;
  const cases = [
    { name: "missing", pkg: { name: "fixture-plugin", version: "1.0.0" } },
    {
      name: "wrong target",
      pkg: {
        name: "fixture-plugin",
        version: "1.0.0",
        exports: { "./gui-experimental": "./gui/other.toml" },
      },
    },
  ];
  for (const { name, pkg } of cases) {
    const dir = makeFixture(t, (root) => {
      fs.writeFileSync(path.join(root, "package.json"), JSON.stringify(pkg, null, 2));
    });
    const out = path.join(dir, "dist", "out.zip");
    assert.throws(() => pack.buildZip({ root: dir, outPath: out }), /gui-experimental/, name);
    assert.equal(fs.existsSync(out), false, name);
  }
});

test("pack: missing entry file throws", async (t) => {
  const pack = await packPromise;
  const dir = makeFixture(t, (root) => fs.rmSync(path.join(root, "gui", "init.js")));
  const out = path.join(dir, "dist", "out.zip");
  assert.throws(() => pack.buildZip({ root: dir, outPath: out }), /gui\/init\.js/);
  assert.equal(fs.existsSync(out), false);
});

test("pack: entry pointing to a directory throws", async (t) => {
  const pack = await packPromise;
  const dir = makeFixture(t, (root) => {
    fs.mkdirSync(path.join(root, "gui", "locales"), { recursive: true });
    fs.writeFileSync(
      path.join(root, "gui", "plugin.toml"),
      'id = "fixture"\nversion = "1.0.0"\nentry = "locales"\n',
    );
  });
  const out = path.join(dir, "dist", "out.zip");
  assert.throws(
    () => pack.buildZip({ root: dir, outPath: out }),
    (err) => {
      assert.match(err.message, /gui\/locales/);
      assert.match(err.message, /must be a file/i);
      return true;
    },
  );
  assert.equal(fs.existsSync(out), false);
});

test("pack: new gui module and locale included, dev files excluded", async (t) => {
  const pack = await packPromise;
  const dir = makeFixture(t, (root) => {
    fs.writeFileSync(path.join(root, "gui", "extra.js"), '"use strict";\n');
    fs.mkdirSync(path.join(root, "gui", "locales"), { recursive: true });
    fs.writeFileSync(path.join(root, "gui", "locales", "de.json"), "{}\n");
    fs.writeFileSync(path.join(root, "gui", "tsconfig.json"), "{}\n");
    fs.writeFileSync(path.join(root, "gui", ".DS_Store"), "junk\n");
    fs.mkdirSync(path.join(root, "gui", "node_modules"), { recursive: true });
    fs.writeFileSync(path.join(root, "gui", "node_modules", "x.js"), "junk\n");
  });
  const out = path.join(dir, "dist", "out.zip");
  pack.buildZip({ root: dir, outPath: out });
  const names = readZip(fs.readFileSync(out)).map((entry) => entry.name);
  assert.ok(names.includes(`${PREFIX}gui/extra.js`));
  assert.ok(names.includes(`${PREFIX}gui/locales/de.json`));
  for (const excluded of [
    `${PREFIX}gui/tsconfig.json`,
    `${PREFIX}gui/.DS_Store`,
    `${PREFIX}gui/node_modules/x.js`,
  ]) {
    assert.ok(!names.includes(excluded), `${excluded} must be excluded`);
  }
});

test("pack: missing required files are reported together", async (t) => {
  const pack = await packPromise;
  const dir = makeFixture(t, (root) => {
    fs.rmSync(path.join(root, "LICENSE"));
    fs.rmSync(path.join(root, "README.ru.md"));
  });
  const out = path.join(dir, "dist", "out.zip");
  assert.throws(
    () => pack.buildZip({ root: dir, outPath: out }),
    (err) => {
      assert.match(err.message, /missing required files/);
      assert.ok(err.message.includes("LICENSE"), err.message);
      assert.ok(err.message.includes("README.ru.md"), err.message);
      return true;
    },
  );
  assert.equal(fs.existsSync(out), false);
});

test("pack: required path that is not a file is reported", async (t) => {
  const pack = await packPromise;
  const dir = makeFixture(t, (root) => {
    fs.rmSync(path.join(root, "README.md"));
    fs.mkdirSync(path.join(root, "README.md"));
  });
  const out = path.join(dir, "dist", "out.zip");
  assert.throws(
    () => pack.buildZip({ root: dir, outPath: out }),
    (err) => {
      assert.match(err.message, /missing required files/);
      assert.ok(err.message.includes("README.md (not a file)"), err.message);
      return true;
    },
  );
  assert.equal(fs.existsSync(out), false);
});

test("pack: CLI exits 1 with a single-line error on invalid JSON", async (t) => {
  const dir = makeTempDir(t);
  for (const [rel, content] of Object.entries({
    ...FIXTURE_FILES,
    "package.json": "{",
  })) {
    const target = path.join(dir, ...rel.split("/"));
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, content);
  }
  fs.mkdirSync(path.join(dir, "scripts"), { recursive: true });
  fs.copyFileSync(
    path.join(REPO_ROOT, "scripts", "pack.mjs"),
    path.join(dir, "scripts", "pack.mjs"),
  );

  const result = spawnSync(process.execPath, [path.join(dir, "scripts", "pack.mjs")], {
    cwd: dir,
    encoding: "utf8",
  });
  const output = `${result.stdout}${result.stderr}`;
  assert.equal(result.status, 1);
  assert.match(output, /pack:/);
  assert.match(output, /JSON/i);
  assert.ok(!output.includes("\n    at "), `unexpected stack trace: ${output}`);
  assert.equal(fs.existsSync(path.join(dir, "dist")), false);
});
