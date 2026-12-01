/**
 * Command registry — one list of named actions that the command palette, the
 * keyboard help, and the scripting API all read from.
 *
 * Keeping a single registry means a new action becomes available in the palette
 * and to scripts the moment it is registered, instead of being wired into three
 * places that drift apart.
 */

export interface CommandContext {
  [key: string]: unknown;
}

export interface Command {
  id: string;
  title: string;
  category: string;
  keywords?: string[];
  hint?: string;
  shortcut?: string;
  /** Hide the command when it cannot run (e.g. nothing selected). */
  available?: () => boolean;
  run: (args?: CommandContext) => void | Promise<void>;
}

const registry = new Map<string, Command>();
const listeners = new Set<() => void>();

export function registerCommand(cmd: Command): () => void {
  if (registry.has(cmd.id)) {
    // Re-registering is how HMR and plugins replace a command; last wins.
    registry.delete(cmd.id);
  }
  registry.set(cmd.id, cmd);
  for (const fn of listeners) fn();
  return () => { registry.delete(cmd.id); for (const fn of listeners) fn(); };
}

export function onCommandsChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

export function allCommands(): Command[] {
  return [...registry.values()];
}

export function availableCommands(): Command[] {
  return allCommands().filter((c) => !c.available || c.available());
}

export function getCommand(id: string): Command | undefined {
  return registry.get(id);
}

export async function runCommand(id: string, args?: CommandContext): Promise<boolean> {
  const cmd = registry.get(id);
  if (!cmd) return false;
  if (cmd.available && !cmd.available()) return false;
  await cmd.run(args);
  return true;
}

/**
 * Subsequence fuzzy match with bonuses for word starts and contiguous runs, so
 * "spl" finds "Split at playhead" and "exp mp4" finds "Export MP4".
 * Returns 0 for no match; higher is better.
 */
export function scoreMatch(query: string, text: string): number {
  const q = query.toLowerCase().trim();
  const t = text.toLowerCase();
  if (!q) return 1;
  // Every whitespace-separated token must match somewhere.
  const tokens = q.split(/\s+/).filter(Boolean);
  let total = 0;
  for (const token of tokens) {
    const s = scoreToken(token, t);
    if (s === 0) return 0;
    total += s;
  }
  return total / tokens.length;
}

function scoreToken(q: string, t: string): number {
  if (t === q) return 100;
  const direct = t.indexOf(q);
  if (direct >= 0) {
    // A prefix beats a mid-word hit; a word start beats both.
    const wordStart = direct === 0 || /[\s\-_/.]/.test(t[direct - 1] ?? '');
    return 60 + (wordStart ? 20 : 0) - Math.min(20, direct);
  }
  // Subsequence: every query char must appear in order.
  let ti = 0, score = 12, streak = 0, matched = 0, first = -1, last = 0;
  for (let qi = 0; qi < q.length; qi++) {
    const ch = q[qi];
    let found = -1;
    while (ti < t.length) { if (t[ti] === ch) { found = ti; break; } ti++; }
    if (found < 0) return 0;
    if (first < 0) first = found;
    last = found;
    matched++;
    if (found === 0 || /[\s\-_/.]/.test(t[found - 1] ?? '')) score += 6;
    streak = qi > 0 && found === ti ? streak + 1 : 0;
    score += streak;
    ti = found + 1;
  }
  // A haystack is title + category + keywords, so almost any short query can be
  // spelled out of unrelated words ("split" out of "Add sound: Pop ... short").
  // Require the letters to sit close together, and keep fuzzy hits below every
  // literal hit so typing a real command name always ranks that command first.
  const span = last - first + 1;
  const density = matched / span;
  if (density < 0.5) return 0;
  const raw = (score + matched) * density - Math.min(10, Math.floor(t.length / 8));
  return Math.max(1, Math.min(45, Math.round(raw)));
}

export interface SearchHit { command: Command; score: number }

/** Ranked palette results. Empty query returns everything, grouped by category. */
export function searchCommands(query: string, limit = 40): SearchHit[] {
  const cmds = availableCommands();
  if (!query.trim()) {
    return cmds
      .slice()
      .sort((a, b) => a.category.localeCompare(b.category) || a.title.localeCompare(b.title))
      .slice(0, limit)
      .map((command) => ({ command, score: 1 }));
  }
  const hits: SearchHit[] = [];
  for (const command of cmds) {
    const haystack = [command.title, command.category, ...(command.keywords ?? [])].join(' ');
    const score = scoreMatch(query, haystack);
    if (score > 0) hits.push({ command, score });
  }
  hits.sort((a, b) => b.score - a.score || a.command.title.localeCompare(b.command.title));
  return hits.slice(0, limit);
}

/** Clear the registry (tests only). */
export function resetCommands(): void {
  registry.clear();
  for (const fn of listeners) fn();
}
