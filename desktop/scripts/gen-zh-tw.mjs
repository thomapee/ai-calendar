// Generates the zh-TW language pack for the embedded dsh web client and the `planner-ui`
// client bundle that ships it.
//
// dsh ships Simplified Chinese (`zh`), English and others, but no Traditional Chinese. Every
// client package registers its dictionaries with `ctx.locale.register(namespace, { zh, en, ... })`
// inside its `lib/client*.js`. This script reads those files with the TypeScript compiler API
// (no code is executed), collects every `zh` dictionary, converts it with opencc-js `cn`->`twp`,
// applies `desktop/resources/dsh/zh-tw-overrides.json`, and writes
//   - desktop/resources/dsh/zh-tw.json                         (the pack, committed)
//   - desktop/resources/dsh/plugins/planner-ui/client.js       (template + pack, committed)
//
// `--check` writes nothing and exits 1 when a dsh upgrade changed the namespace or key set, a
// placeholder broke, a registration could not be resolved, an override no longer matches, or
// the committed client.js is not template + pack. Task 10's internals check runs it.
//
// usage: node desktop/scripts/gen-zh-tw.mjs [--check]
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const DESKTOP = path.resolve(HERE, "..");
const RESOURCES = path.join(DESKTOP, "resources", "dsh");
const SCOPE = path.join(
  DESKTOP,
  "build",
  "dsh",
  "node_modules",
  "@deepseek-ai",
);
const PACK_FILE = path.join(RESOURCES, "zh-tw.json");
const OVERRIDES_FILE = path.join(RESOURCES, "zh-tw-overrides.json");
const CLIENT_FILE = path.join(RESOURCES, "plugins", "planner-ui", "client.js");
const TEMPLATE_FILE = path.join(HERE, "planner-ui-client.template.js");
const PACK_MARKER = "/*PACK*/ {}";

// ---------- extraction (TypeScript compiler API) ----------

class Unresolved extends Error {}

/** The initializer of the nearest enclosing `const/let/var name = ...` visible from `node`. */
function findBinding(node, name) {
  for (let scope = node.parent; scope; scope = scope.parent) {
    const statements =
      ts.isSourceFile(scope) || ts.isBlock(scope) || ts.isModuleBlock(scope)
        ? scope.statements
        : [];
    for (const statement of statements) {
      if (!ts.isVariableStatement(statement)) continue;
      for (const decl of statement.declarationList.declarations)
        if (
          ts.isIdentifier(decl.name) &&
          decl.name.text === name &&
          decl.initializer
        )
          return decl.initializer;
    }
  }
  return undefined;
}

function propertyName(prop) {
  const n = prop.name;
  if (ts.isIdentifier(n) || ts.isStringLiteral(n) || ts.isNumericLiteral(n))
    return n.text;
  if (ts.isNoSubstitutionTemplateLiteral(n)) return n.text;
  if (ts.isComputedPropertyName(n)) return evaluate(n.expression);
  throw new Unresolved("unsupported property name");
}

/** Evaluates literals, objects, spreads, constants and string concatenation. Nothing else. */
function evaluate(node, depth = 0) {
  if (depth > 50) throw new Unresolved("expression too deep");
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
    return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (
    ts.isParenthesizedExpression(node) ||
    ts.isAsExpression(node) ||
    ts.isNonNullExpression(node)
  )
    return evaluate(node.expression, depth + 1);
  if (ts.isIdentifier(node)) {
    const init = findBinding(node, node.text);
    if (!init) throw new Unresolved(`no constant binding for ${node.text}`);
    return evaluate(init, depth + 1);
  }
  if (ts.isBinaryExpression(node)) {
    if (node.operatorToken.kind === ts.SyntaxKind.PlusToken)
      return (
        String(evaluate(node.left, depth + 1)) +
        String(evaluate(node.right, depth + 1))
      );
    throw new Unresolved("unsupported binary expression");
  }
  if (ts.isTemplateExpression(node))
    return (
      node.head.text +
      node.templateSpans
        .map((s) => String(evaluate(s.expression, depth + 1)) + s.literal.text)
        .join("")
    );
  if (
    ts.isCallExpression(node) &&
    node.expression.getText() === "Object.freeze" &&
    node.arguments.length === 1
  )
    return evaluate(node.arguments[0], depth + 1);
  if (ts.isArrayLiteralExpression(node))
    return node.elements.map((e) => evaluate(e, depth + 1));
  if (ts.isPropertyAccessExpression(node)) {
    const target = evaluate(node.expression, depth + 1);
    if (
      target !== null &&
      typeof target === "object" &&
      node.name.text in target
    )
      return target[node.name.text];
    throw new Unresolved(`no property ${node.name.text}`);
  }
  if (
    ts.isCallExpression(node) &&
    ts.isPropertyAccessExpression(node.expression) &&
    node.expression.name.text === "join" &&
    node.arguments.length === 1
  ) {
    const list = evaluate(node.expression.expression, depth + 1);
    if (Array.isArray(list))
      return list.join(evaluate(node.arguments[0], depth + 1));
  }
  if (ts.isObjectLiteralExpression(node)) {
    const out = {};
    for (const prop of node.properties) {
      if (ts.isSpreadAssignment(prop))
        Object.assign(out, evaluate(prop.expression, depth + 1));
      else if (ts.isShorthandPropertyAssignment(prop))
        out[prop.name.text] = evaluate(prop.name, depth + 1);
      else if (ts.isPropertyAssignment(prop))
        out[propertyName(prop)] = evaluate(prop.initializer, depth + 1);
      else throw new Unresolved("unsupported object member");
    }
    return out;
  }
  throw new Unresolved(`unsupported expression ${ts.SyntaxKind[node.kind]}`);
}

/**
 * The `zh` member of a dictionary-set expression, evaluated lazily so an unrelated locale
 * (ja, es...) that cannot be evaluated does not matter. Returns undefined when there is none.
 */
function zhOf(node, depth = 0) {
  if (depth > 50) throw new Unresolved("dictionary expression too deep");
  if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node))
    return zhOf(node.expression, depth + 1);
  if (
    ts.isCallExpression(node) &&
    node.expression.getText() === "Object.freeze"
  )
    return zhOf(node.arguments[0], depth + 1);
  if (ts.isIdentifier(node)) {
    const init = findBinding(node, node.text);
    if (!init) throw new Unresolved(`no constant binding for ${node.text}`);
    return zhOf(init, depth + 1);
  }
  if (!ts.isObjectLiteralExpression(node))
    throw new Unresolved(
      `dictionary set is a ${ts.SyntaxKind[node.kind]}, not an object literal`,
    );
  let found;
  for (const prop of node.properties) {
    if (ts.isSpreadAssignment(prop)) {
      found = zhOf(prop.expression, depth + 1) ?? found;
    } else if (ts.isShorthandPropertyAssignment(prop)) {
      if (prop.name.text === "zh") found = evaluate(prop.name);
    } else if (ts.isPropertyAssignment(prop) && propertyName(prop) === "zh") {
      found = evaluate(prop.initializer);
    }
  }
  return found;
}

function isDictionary(value) {
  return (
    value !== null &&
    typeof value === "object" &&
    Object.values(value).every((v) => typeof v === "string" || isDictionary(v))
  );
}

/**
 * The zh dictionary of `register(ns, locale, dict)`: a literal locale, or the `[locale, dict]`
 * pair variables of an enclosing `for (const [locale, dict] of <array of pairs>)` loop.
 */
function zhOfLocaleArgs(call, localeArg, dictArg) {
  for (let n = call.parent; n; n = n.parent) {
    if (
      ts.isForOfStatement(n) &&
      ts.isVariableDeclarationList(n.initializer) &&
      ts.isArrayBindingPattern(n.initializer.declarations[0].name)
    ) {
      const [l, d] = n.initializer.declarations[0].name.elements.map((e) =>
        ts.isBindingElement(e) && ts.isIdentifier(e.name) ? e.name.text : "",
      );
      if (
        ts.isIdentifier(localeArg) &&
        ts.isIdentifier(dictArg) &&
        localeArg.text === l &&
        dictArg.text === d
      ) {
        const pairs = evaluate(n.expression);
        if (!Array.isArray(pairs))
          throw new Unresolved("loop source is not an array");
        return pairs.find((p) => Array.isArray(p) && p[0] === "zh")?.[1];
      }
    }
  }
  return evaluate(localeArg) === "zh" ? evaluate(dictArg) : undefined;
}

/**
 * Every `<x>.locale.register(namespace, ...)` call in the given client files, as the
 * namespace's `zh` dictionary. A call that cannot be resolved is reported, never skipped.
 * @param {{name: string, text: string}[]} files
 */
export function extractZhDictionaries(files) {
  const dicts = {};
  const owners = {};
  const unresolved = [];
  const noZh = [];
  for (const { name, text } of files) {
    const source = ts.createSourceFile(
      name,
      text,
      ts.ScriptTarget.ES2022,
      true,
      ts.ScriptKind.JS,
    );
    const visit = (node) => {
      if (
        ts.isCallExpression(node) &&
        ts.isPropertyAccessExpression(node.expression) &&
        node.expression.name.text === "register" &&
        /(^|\.)locale$/.test(node.expression.expression.getText())
      ) {
        const line =
          source.getLineAndCharacterOfPosition(node.getStart()).line + 1;
        try {
          const args = node.arguments;
          if (args.length < 2)
            throw new Unresolved("register needs a dictionary");
          const ns = evaluate(args[0]);
          if (typeof ns !== "string")
            throw new Unresolved("namespace is not a string");
          let zh;
          if (args.length >= 3) {
            zh = zhOfLocaleArgs(node, args[1], args[2]);
          } else {
            zh = zhOf(args[1]);
          }
          if (zh === undefined) noZh.push({ file: name, line, ns });
          else if (!isDictionary(zh))
            throw new Unresolved("zh dictionary has a non-string value");
          else {
            dicts[ns] = { ...dicts[ns], ...zh };
            owners[ns] ??= name;
          }
        } catch (error) {
          if (!(error instanceof Unresolved)) throw error;
          unresolved.push({
            file: name,
            line,
            reason: `dictionary: ${error.message}`,
            code: node.getText().slice(0, 120),
          });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return { dicts, owners, unresolved, noZh };
}

/** Reads every `@deepseek-ai/<pkg>/lib/client*.js` under a staged `node_modules/@deepseek-ai`. */
export function readClientFiles(scope) {
  const files = [];
  for (const pkg of fs.readdirSync(scope).sort()) {
    const lib = path.join(scope, pkg, "lib");
    if (!fs.existsSync(lib)) continue;
    for (const file of fs.readdirSync(lib).sort())
      if (/^client.*\.js$/.test(file))
        files.push({
          name: `${pkg}/lib/${file}`,
          text: fs.readFileSync(path.join(lib, file), "utf8"),
        });
  }
  return files;
}

// ---------- conversion ----------

/** Brace placeholders and slash commands, sorted; these must survive conversion unchanged. */
export function placeholders(s) {
  return (s.match(/\{\w+\}|\/[a-z][\w-]*/g) ?? []).sort();
}

const samePlaceholders = (a, b) =>
  JSON.stringify(placeholders(a)) === JSON.stringify(placeholders(b));

/**
 * @param dicts namespace -> zh dictionary
 * @param options.convert Simplified -> Traditional string converter
 * @param options.replacements [from, to] substring replacements, applied in order
 * @param options.strings namespace -> { "dotted.key": exact zh-TW string }
 */
export function convertPack(dicts, { convert, replacements, strings }) {
  const pack = {};
  const placeholderBreaks = [];
  const usedOverrides = new Set();
  let total = 0;
  let changed = 0;
  const walk = (ns, node, prefix) => {
    const out = {};
    for (const [key, value] of Object.entries(node)) {
      const full = prefix ? `${prefix}.${key}` : key;
      if (typeof value !== "string") {
        out[key] = walk(ns, value, full);
        continue;
      }
      total++;
      let tw = convert(value);
      for (const [from, to] of replacements) tw = tw.split(from).join(to);
      const exact = strings?.[ns]?.[full] ?? strings?.[ns]?.[key];
      if (exact !== undefined) {
        tw = exact;
        usedOverrides.add(
          `${ns}/${strings?.[ns]?.[full] !== undefined ? full : key}`,
        );
      }
      if (!samePlaceholders(value, tw))
        placeholderBreaks.push({ ns, key: full, zh: value, tw });
      if (tw !== value) changed++;
      out[key] = tw;
    }
    return out;
  };
  for (const [ns, dict] of Object.entries(dicts)) pack[ns] = walk(ns, dict, "");
  const staleOverrides = [];
  for (const [ns, keys] of Object.entries(strings ?? {}))
    for (const key of Object.keys(keys))
      if (!usedOverrides.has(`${ns}/${key}`))
        staleOverrides.push(`${ns}/${key}`);
  return {
    pack,
    stats: {
      namespaces: Object.keys(pack).length,
      strings: total,
      changed,
      placeholderBreaks,
      staleOverrides,
    },
  };
}

// ---------- comparison with the committed pack ----------

function flatten(node, prefix = "", out = new Map()) {
  for (const [k, v] of Object.entries(node)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") out.set(key, v);
    else flatten(v, key, out);
  }
  return out;
}

/** Compares a freshly generated pack with the committed one. Only the key set is fatal. */
export function checkPack(committed, next) {
  const cNs = Object.keys(committed);
  const nNs = Object.keys(next);
  const addedNamespaces = nNs.filter((n) => !(n in committed));
  const removedNamespaces = cNs.filter((n) => !(n in next));
  const addedKeys = [];
  const removedKeys = [];
  let valueChanges = 0;
  for (const ns of nNs.filter((n) => n in committed)) {
    const a = flatten(committed[ns]);
    const b = flatten(next[ns]);
    for (const [k, v] of b) {
      if (!a.has(k)) addedKeys.push(`${ns}.${k}`);
      else if (a.get(k) !== v) valueChanges++;
    }
    for (const k of a.keys()) if (!b.has(k)) removedKeys.push(`${ns}.${k}`);
  }
  return {
    ok:
      addedNamespaces.length +
        removedNamespaces.length +
        addedKeys.length +
        removedKeys.length ===
      0,
    addedNamespaces,
    removedNamespaces,
    addedKeys,
    removedKeys,
    valueChanges,
  };
}

// ---------- the client bundle ----------

/** The client template with the pack embedded at its `/*PACK*\/ {}` marker. */
export function buildClient(template, pack) {
  if (!template.includes(PACK_MARKER))
    throw new Error(`client template has no ${PACK_MARKER} marker`);
  return template.replace(PACK_MARKER, () => JSON.stringify(pack));
}

// ---------- CLI ----------

function loadConverter() {
  const OpenCC = createRequire(import.meta.url)("opencc-js");
  return OpenCC.Converter({ from: "cn", to: "twp" });
}

function generate() {
  if (!fs.existsSync(SCOPE))
    throw new Error(
      `staged dsh not found at ${SCOPE}; run pnpm desktop:stage-dsh`,
    );
  const extracted = extractZhDictionaries(readClientFiles(SCOPE));
  const overrides = JSON.parse(fs.readFileSync(OVERRIDES_FILE, "utf8"));
  const converted = convertPack(extracted.dicts, {
    convert: loadConverter(),
    replacements: overrides.replacements ?? [],
    strings: overrides.strings ?? {},
  });
  return { ...converted, extracted };
}

function report({ stats, extracted }) {
  console.log(
    `namespaces ${stats.namespaces}; strings ${stats.strings}; changed ${stats.changed}; ` +
      `placeholder mismatches ${stats.placeholderBreaks.length}; unresolved registrations ${extracted.unresolved.length}; ` +
      `stale overrides ${stats.staleOverrides.length}`,
  );
  for (const b of stats.placeholderBreaks)
    console.error(`placeholder: ${b.ns}.${b.key}: ${b.zh} -> ${b.tw}`);
  for (const u of extracted.unresolved)
    console.error(`unresolved: ${u.file}:${u.line}: ${u.reason}: ${u.code}`);
  for (const s of stats.staleOverrides) console.error(`stale override: ${s}`);
}

function main() {
  const check = process.argv.includes("--check");
  const result = generate();
  report(result);
  const problems =
    result.stats.placeholderBreaks.length +
    result.extracted.unresolved.length +
    result.stats.staleOverrides.length;
  const template = fs.readFileSync(TEMPLATE_FILE, "utf8");
  if (check) {
    const committed = JSON.parse(fs.readFileSync(PACK_FILE, "utf8"));
    const diff = checkPack(committed, result.pack);
    for (const line of [
      ...diff.addedNamespaces.map((n) => `added namespace: ${n}`),
      ...diff.removedNamespaces.map((n) => `removed namespace: ${n}`),
      ...diff.addedKeys.map((k) => `added key: ${k}`),
      ...diff.removedKeys.map((k) => `removed key: ${k}`),
    ])
      console.error(line);
    const clientCurrent = fs.existsSync(CLIENT_FILE)
      ? fs.readFileSync(CLIENT_FILE, "utf8").replace(/\r\n/g, "\n")
      : "";
    const clientStale = clientCurrent !== buildClient(template, committed);
    if (clientStale)
      console.error(
        "client.js is not template + committed pack; run gen-zh-tw.mjs",
      );
    if (diff.valueChanges > 0)
      console.warn(
        `${diff.valueChanges} string(s) differ from the committed pack (keys unchanged); regenerate when convenient`,
      );
    if (!diff.ok || problems > 0 || clientStale) {
      console.error(
        "zh-TW pack check FAILED; run: node desktop/scripts/gen-zh-tw.mjs",
      );
      process.exit(1);
    }
    console.log("zh-TW pack check passed");
    return;
  }
  if (problems > 0) {
    console.error("not writing: fix the problems above first");
    process.exit(1);
  }
  fs.writeFileSync(PACK_FILE, `${JSON.stringify(result.pack, null, 2)}\n`);
  fs.writeFileSync(CLIENT_FILE, buildClient(template, result.pack));
  console.log(`wrote ${PACK_FILE} and ${CLIENT_FILE}`);
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  main();
