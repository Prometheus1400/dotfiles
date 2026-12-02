/** A background title lookup. Drive titles persist in the title cache; PR titles stay in memory. */
export type Lookup = {
  read(text: string): string | undefined;
} & ({ kind: "drive"; tool: string; args: Record<string, unknown> } | { kind: "pr"; url: string });

/** How a bare URL renders. `key` identifies the target, so variants of one URL share a lookup. */
export type Chip = { key: string; label: string; lookup?: Lookup };
