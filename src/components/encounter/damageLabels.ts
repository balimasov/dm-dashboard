/** The three damage figures every combatant reduces to — one name and one plain explanation, shared by the tables and the "where the numbers come from" block. */
export const DMG_LABELS = {
  standard: {
    label: "Dmg · basic",
    description: "One Attack action without spells or limited resources, multiattack included.",
  },
  perRound: {
    label: "Dmg · avg round",
    description: "Average damage per round over the target rounds, spending limited resources best-first.",
  },
  opening: {
    label: "Dmg · burst",
    description: "Damage in round 1, when the resources you chose (Fully rested / Current) are available.",
  },
} as const;
