/**
 * The colour a customer may order: the one they asked for if the bike comes in it (spelled as
 * staff listed it), or the only colour there is. undefined = they asked for a colour the bike
 * no longer comes in; null = they weren't asked (older app versions) or none are listed.
 */
export function orderedColour(colours: string[], wanted: string | null | undefined): string | null | undefined {
  if (!colours.length) return null;
  if (!wanted?.trim()) return colours.length === 1 ? colours[0] : null;
  const w = wanted.trim().toLowerCase();
  return colours.find((c) => c.trim().toLowerCase() === w);
}

export const colourGone = (bikeName: string, colours: string[], wanted: string) =>
  `${bikeName} no longer comes in ${wanted}. Open the bike again and choose ${colours.join(' or ')}.`;

/** Bikes in the colour the customer chose first, the rest in the same order. */
export function inColourFirst<T extends { color: string | null }>(units: T[], wanted: string | null | undefined): T[] {
  if (!wanted) return units;
  const match = (u: T) => sameColour(u.color, wanted);
  return [...units.filter(match), ...units.filter((u) => !match(u))];
}

export const sameColour = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();
