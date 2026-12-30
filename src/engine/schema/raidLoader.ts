import { BotPatternsSchema, RaidSchema, type BotPatternsDef, type RaidDef } from "./raidSchema";
import { solverEntityIssues } from "./raidSchemaEntities";

export function loadRaid(value: unknown): RaidDef {
  const result = RaidSchema.safeParse(value);
  if (!result.success) {
    throw new Error(`Invalid raid data:\n${result.error.message}`);
  }
  return result.data;
}

export function loadBotPatterns(value: unknown): BotPatternsDef {
  const result = BotPatternsSchema.safeParse(value);
  if (!result.success) {
    throw new Error(`Invalid bot pattern data:\n${result.error.message}`);
  }
  return result.data;
}

export function applyBotPatterns(raid: RaidDef, botPatterns: BotPatternsDef): RaidDef {
  for (const hint of botPatterns.hints ?? []) {
    if (hint.event !== undefined && !raid.events.some(event => event.id === hint.event)) {
      throw new Error(`Invalid bot pattern data:
hint "${hint.text}" references unknown event "${hint.event}"`);
    }
  }
  const [entityIssue] = solverEntityIssues(botPatterns.solvers, raid.entities);
  if (entityIssue) {
    throw new Error(`Invalid bot pattern data:
${entityIssue.path.join(".")}: ${entityIssue.message}`);
  }
  return {
    ...raid,
    botSolvers: botPatterns.solvers ?? raid.botSolvers,
    hints: botPatterns.hints,
    players: raid.players.map(player => {
      const pattern = botPatterns.players[player.id];
      return pattern ? { ...player, pattern } : player;
    }),
  };
}
