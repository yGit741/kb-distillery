/**
 * "Surprise me": the page to put in the middle. Picked at random among the pages with enough drawn links to make an
 * orbit worth looking at (three or more; any linked page when none has three), and never the page already there, so
 * a second press always moves on.
 */
export function surprisePick(ids: readonly string[], links: (id: string) => number, current: string | null = null, random: () => number = Math.random): string | null {
  const others = ids.filter((id) => id !== current);
  const rich = others.filter((id) => links(id) >= 3);
  const pool = rich.length ? rich : others.filter((id) => links(id) > 0);
  if (!pool.length) return null;
  return pool[Math.min(pool.length - 1, Math.floor(random() * pool.length))]!;
}
