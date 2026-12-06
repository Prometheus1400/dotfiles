// Typed, validated sections of settings.json. Each extension declares its section as a TypeBox object whose
// leaves carry a `default` and a `description`; reading a section never throws. A missing value takes its
// default; an invalid one takes its default and is reported once, so a typo can't silently change behavior.
import { getAgentDir, SettingsManager, type ExtensionAPI, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { Type, type Static, type TObject, type TSchema } from "typebox";
import { Value } from "typebox/value";
import type { KeyId } from "@earendil-works/pi-tui";

export { Type };

export type Section<S extends TObject = TObject> = { readonly key: string; readonly schema: S };

/** Declare the `key` section of settings.json. */
export const section = <S extends TObject>(key: string, schema: S): Section<S> => ({ key, schema });

/** The decoded value of a section. */
export type Config<T extends Section> = Static<T["schema"]>;

export type Read<S extends TObject> = { readonly value: Static<S>; readonly problems: readonly string[] };

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isObjectSchema = (s: TSchema): s is TObject => (s as { type?: unknown }).type === "object" && isRecord((s as TObject).properties);
const fallback = (s: TSchema): unknown => structuredClone((s as { default?: unknown }).default);

function decode(schema: TSchema, raw: unknown, path: string, problems: string[]): unknown {
  if (isObjectSchema(schema)) {
    if (raw !== undefined && !isRecord(raw)) problems.push(`${path}: expected an object`);
    const source = isRecord(raw) ? raw : {};
    const known = Object.keys(schema.properties);
    for (const key of Object.keys(source)) if (!known.includes(key)) problems.push(`${path}.${key}: unknown setting`);
    const out: Record<string, unknown> = {};
    for (const key of known) {
      const value = decode(schema.properties[key] as TSchema, source[key], `${path}.${key}`, problems);
      if (value !== undefined) out[key] = value;
    }
    return out;
  }
  if (raw === undefined) return fallback(schema);
  if (Value.Check(schema, raw)) return raw;
  problems.push(`${path}: ${describeInvalid(schema, raw)}`);
  return fallback(schema);
}

function describeInvalid(schema: TSchema, raw: unknown): string {
  const first = Value.Errors(schema, raw)[0];
  const shown = JSON.stringify(raw);
  return `${first?.message ?? "invalid value"} (got ${shown && shown.length > 40 ? `${shown.slice(0, 39)}…` : shown}; using the default)`;
}

/** Decode a section from a settings object (the result of `pi.getSettings()`). */
export function decodeSection<S extends TObject>({ key, schema }: Section<S>, settings: unknown): Read<S> {
  const problems: string[] = [];
  const value = decode(schema, isRecord(settings) ? settings[key] : undefined, key, problems) as Static<S>;
  return { value, problems };
}

/** A section with every key at its default. */
export const defaults = <S extends TObject>(s: Section<S>): Static<S> => decodeSection(s, {}).value;

const reported = new Set<string>();

/**
 * The effective settings. `pi.getSettings()` throws while extensions load, so load time reads the settings files
 * directly; registration-time switches such as `enabled` work either way.
 */
export function effectiveSettings(pi: Pick<ExtensionAPI, "getSettings">): unknown {
  try {
    return pi.getSettings();
  } catch {
    return SettingsManager.create(process.cwd(), getAgentDir()).getSettings();
  }
}

/** Read a section from the effective settings, warning once per problem in the UI when one is available. */
export function readSettings<S extends TObject>(pi: Pick<ExtensionAPI, "getSettings">, s: Section<S>, ctx?: ExtensionContext): Static<S> {
  const { value, problems } = decodeSection(s, effectiveSettings(pi));
  for (const problem of problems) {
    if (reported.has(problem) || !ctx?.hasUI) continue;
    reported.add(problem);
    ctx.ui.notify(`settings.json ${problem}`, "warning");
  }
  return value;
}

// ── schema helpers: every leaf has a default and a description ──

type Doc = { readonly description: string };

export const flag = (value: boolean, description: string) => Type.Boolean({ default: value, description });
export const int = (value: number, description: string, range: { readonly min?: number; readonly max?: number } = {}) =>
  Type.Integer({
    default: value,
    description,
    ...(range.min !== undefined ? { minimum: range.min } : {}),
    ...(range.max !== undefined ? { maximum: range.max } : {}),
  });
export const num = (value: number, description: string, range: { readonly min?: number; readonly max?: number } = {}) =>
  Type.Number({
    default: value,
    description,
    ...(range.min !== undefined ? { minimum: range.min } : {}),
    ...(range.max !== undefined ? { maximum: range.max } : {}),
  });
export const ms = (value: number, description: string, min = 0) => int(value, description, { min });
export const text = (value: string, description: string) => Type.String({ default: value, description });

const special =
  "escape|esc|enter|return|tab|space|backspace|delete|insert|clear|home|end|pageUp|pageDown|up|down|left|right|f1[0-2]|f[1-9]";
const keyPattern = `^(?:(?:ctrl|shift|alt|super)\\+){0,4}(?:[a-z0-9\`=\\[\\];',./!@#$%^&*()_+|~{}:<>?\\\\-]|${special})$`;
/** A Pi key identifier such as `ctrl+shift+s`. */
export const key = (value: KeyId, description: string) =>
  Type.Unsafe<KeyId>(Type.String({ default: value, description, pattern: keyPattern }));
export const oneOf = <const T extends [string, ...string[]]>(values: readonly [...T], value: T[number], description: string) =>
  Type.Enum<T>(values, { default: value, description });
export const group = <P extends Record<string, TSchema>>(properties: P, doc?: Doc) => Type.Object(properties, doc ?? {});

// ── docs: one Markdown table row per leaf ──

export type Leaf = { readonly path: string; readonly value: unknown; readonly description: string };

/** Every leaf setting of a section with its full dotted path, default, and description. */
export const settingsLeaves = ({ key, schema }: Section): Leaf[] => {
  const out: Leaf[] = [];
  const walk = (s: TSchema, path: string) => {
    if (isObjectSchema(s)) {
      for (const [k, sub] of Object.entries(s.properties)) walk(sub as TSchema, `${path}.${k}`);
      return;
    }
    const meta = s as { default?: unknown; description?: string };
    out.push({ path, value: meta.default, description: meta.description ?? "" });
  };
  walk(schema, key);
  return out;
};

export const settingsRows = (section: Section): string[] =>
  settingsLeaves(section).map(({ path, value, description }) => `| \`${path}\` | \`${JSON.stringify(value)}\` | ${description} |`);
