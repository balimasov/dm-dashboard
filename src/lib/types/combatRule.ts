import { Ruleset } from "./character";

/**
 * A feature the calculator saw on a synced character but has no rule for
 * (`COMBAT_RULES` in `encounter/combatRules.ts`) — recorded so someone can
 * decide whether it adds damage. The table is *global* (shared by every
 * campaign): what a feature does is a fact about the rules, not about one
 * campaign, so unlike the other tables it has no `campaign_id` and nothing
 * cascades when a campaign is deleted.
 */
export interface CombatRuleObservation {
  /** `${ruleset}|${name}|${source}` — one row per distinct feature. */
  key: string;
  name: string;
  source: string;
  ruleset: Ruleset;
  /** How D&D Beyond classifies the feature's activation (action, bonusAction, reaction, special, other). */
  group: string;
  /** A first look at the description, to help whoever reviews it. */
  sample?: string;
  /** Always "unreviewed" for now — a reviewed feature becomes a rule in the catalog instead. */
  status: "unreviewed";
  firstSeenAt: string;
}
