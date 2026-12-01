/**
 * Scripting / plugin API.
 *
 * Scripts are JSON recipes — an ordered list of registered commands with
 * arguments — NOT eval'd JavaScript. That is a deliberate limit: a recipe can
 * only do what the palette can do, it cannot read the network or the DOM, and
 * an imported recipe can be validated and previewed before it runs. Plugins
 * that need more can register their own commands through the same registry.
 *
 * The public surface is `window.lemonit`, installed once at startup.
 */
import { allCommands, availableCommands, getCommand, runCommand, registerCommand, searchCommands, type Command, type CommandContext } from './commands';
import { renderQueue } from './renderQueue';

export const RECIPE_VERSION = 1;

export interface RecipeStep {
  cmd: string;
  args?: CommandContext;
  /** Milliseconds to wait after this step, for actions that need a frame. */
  wait?: number;
}

export interface Recipe {
  version: number;
  name?: string;
  steps: RecipeStep[];
}

export interface StepResult {
  index: number;
  cmd: string;
  ok: boolean;
  reason?: string;
}

export interface RecipeResult {
  ok: boolean;
  ran: number;
  results: StepResult[];
  error?: string;
}

const MAX_STEPS = 500;
const MAX_WAIT = 5000;

/** Validate a recipe without running anything, so the UI can preview it. */
export function validateRecipe(input: unknown): { ok: boolean; errors: string[]; recipe: Recipe | null } {
  const errors: string[] = [];
  if (!input || typeof input !== 'object') return { ok: false, errors: ['Recipe must be an object'], recipe: null };
  const r = input as Partial<Recipe>;
  if (r.version !== RECIPE_VERSION) errors.push(`Unsupported recipe version ${String(r.version)} (expected ${RECIPE_VERSION})`);
  if (!Array.isArray(r.steps)) errors.push('Recipe needs a steps array');
  const steps = Array.isArray(r.steps) ? r.steps : [];
  if (steps.length > MAX_STEPS) errors.push(`Too many steps (${steps.length}, max ${MAX_STEPS})`);
  steps.forEach((s, i) => {
    if (!s || typeof s !== 'object') { errors.push(`Step ${i + 1} is not an object`); return; }
    if (typeof s.cmd !== 'string' || !s.cmd) { errors.push(`Step ${i + 1} has no cmd`); return; }
    if (!getCommand(s.cmd)) errors.push(`Step ${i + 1}: unknown command "${s.cmd}"`);
    if (s.args !== undefined && (typeof s.args !== 'object' || s.args === null || Array.isArray(s.args))) {
      errors.push(`Step ${i + 1}: args must be an object`);
    }
    if (s.wait !== undefined && (typeof s.wait !== 'number' || s.wait < 0 || s.wait > MAX_WAIT)) {
      errors.push(`Step ${i + 1}: wait must be 0..${MAX_WAIT} ms`);
    }
  });
  if (errors.length) return { ok: false, errors, recipe: null };
  return { ok: true, errors: [], recipe: { version: RECIPE_VERSION, name: r.name, steps } };
}

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Run a recipe. Stops at the first failure so a broken step cannot cascade into
 * a hundred destructive edits. `dryRun` reports what would happen.
 */
export async function runRecipe(input: unknown, opts: { dryRun?: boolean } = {}): Promise<RecipeResult> {
  const v = validateRecipe(input);
  if (!v.ok || !v.recipe) return { ok: false, ran: 0, results: [], error: v.errors.join('; ') };
  const results: StepResult[] = [];
  for (let i = 0; i < v.recipe.steps.length; i++) {
    const step = v.recipe.steps[i];
    const cmd = getCommand(step.cmd)!;
    if (cmd.available && !cmd.available()) {
      results.push({ index: i, cmd: step.cmd, ok: false, reason: 'Not available right now' });
      return { ok: false, ran: results.length, results, error: `Step ${i + 1} (${step.cmd}) is not available` };
    }
    if (opts.dryRun) { results.push({ index: i, cmd: step.cmd, ok: true }); continue; }
    try {
      const ok = await runCommand(step.cmd, step.args);
      results.push({ index: i, cmd: step.cmd, ok });
      if (!ok) return { ok: false, ran: results.length, results, error: `Step ${i + 1} (${step.cmd}) did not run` };
    } catch (e) {
      results.push({ index: i, cmd: step.cmd, ok: false, reason: e instanceof Error ? e.message : String(e) });
      return { ok: false, ran: results.length, results, error: `Step ${i + 1} (${step.cmd}) threw` };
    }
    if (step.wait) await sleep(Math.min(MAX_WAIT, step.wait));
  }
  return { ok: true, ran: results.length, results };
}

/** Serialize a set of command ids into a shareable recipe. */
export function makeRecipe(name: string, steps: RecipeStep[]): Recipe {
  return { version: RECIPE_VERSION, name, steps };
}

export interface LemonitApi {
  version: number;
  /** Every registered command id. */
  list: () => { id: string; title: string; category: string; available: boolean }[];
  search: (q: string) => { id: string; title: string; category: string }[];
  run: (id: string, args?: CommandContext) => Promise<boolean>;
  recipe: (r: unknown, opts?: { dryRun?: boolean }) => Promise<RecipeResult>;
  validate: (r: unknown) => { ok: boolean; errors: string[] };
  /** Plugins register their own commands here; returns an unregister function. */
  register: (c: Command) => () => void;
  queue: {
    counts: () => ReturnType<typeof renderQueue.counts>;
    cancel: (id: string) => void;
    retry: (id: string) => void;
  };
}

/** Build the API object. Exposed for tests without touching window. */
export function buildApi(): LemonitApi {
  return {
    version: RECIPE_VERSION,
    list: () => allCommands().map((c) => ({ id: c.id, title: c.title, category: c.category, available: !c.available || c.available() })),
    search: (q: string) => searchCommands(q).map((h) => ({ id: h.command.id, title: h.command.title, category: h.command.category })),
    run: (id, args) => runCommand(id, args),
    recipe: (r, opts) => runRecipe(r, opts),
    validate: (r) => { const v = validateRecipe(r); return { ok: v.ok, errors: v.errors }; },
    register: (c) => registerCommand(c),
    queue: {
      counts: () => renderQueue.counts(),
      cancel: (id) => renderQueue.cancel(id),
      retry: (id) => renderQueue.retry(id),
    },
  };
}

declare global {
  interface Window { lemonit?: LemonitApi }
}

let installed = false;
export function installScriptingApi(): void {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  window.lemonit = buildApi();
}

/** Test seam. */
export function resetScriptingInstall(): void { installed = false; }

/** Commands a recipe can use right now, for the UI's picker. */
export function recipeChoices() {
  return availableCommands().map((c) => ({ id: c.id, title: c.title, category: c.category }));
}
