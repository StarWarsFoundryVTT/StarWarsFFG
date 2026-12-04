export default class EffectHelpers {

  // Our custom durations live in system.duration; core's duration is ignored
  static DURATION_LABELS = {
    once: "SWFFG.Effect.Duration.NextCheck",
    combat: "SWFFG.Effect.Duration.CombatEnd",
  };

  // Map an ActiveEffect to what the effects tab displays
  static transformEffects(effect) {
    const durationKey = EffectHelpers.DURATION_LABELS[effect.system?.duration] ?? "SWFFG.Effect.Duration.Permanent";
    const duration = game.i18n.localize(durationKey);

    const changes = effect.system.changes.map((change) => ({
      // LStrip 'system.' for shorter keys
      key: change.key.startsWith("system.") ? change.key.substring(7) : change.key,
      type: game.i18n.localize(ActiveEffect.implementation.CHANGE_TYPES[change.type]?.label ?? change.type),
      value: change.value,
    }));

    return {
      id: effect.id,
      name: effect.name,
      parentName: effect.parent.name,
      active: effect.active,
      duration,
      changes,
    };
  }
}
