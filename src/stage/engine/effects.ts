import { Action } from "./actions.ts";
import { EFFECTS } from "./effect.ts";
import * as C from "./effects/cards.ts";
import * as G from "./effects/gauges.ts";
import * as H from "./effects/hearts.ts";
import * as T from "./effects/triggers.ts";

/** QuestLiveSkillModel.CreateSkillEffect (0x4361300): the class of each action */
Object.assign(EFFECTS, {
  [Action.GetHeart]: H.GetHeart, [Action.LoveUpBuff]: H.LoveUpBuff, [Action.BpUpBuff]: H.BpUpBuff,
  [Action.RecoverMental]: G.RecoverMental, [Action.RegenMental]: G.RegenMental, [Action.MentalBarrier]: G.MentalBarrierBuff,
  [Action.AddVoltage]: G.AddVoltage, [Action.RegenVoltage]: G.RegenVoltage, [Action.Branch]: T.Branch,
  [Action.Reshuffle]: C.Reshuffle, [Action.RecoverAP]: G.RecoverAP, [Action.CardSearch]: C.CardSearch, [Action.HeartUp]: H.HeartUp,
  [Action.ChangeAP]: C.ChangeAP, [Action.ChangeParamValue]: C.ChangeParamValue, [Action.CardMove]: C.CardMove,
  [Action.ChangeHandCardCount]: C.ChangeHandCardCount, [Action.ChangeAPIncreaseSpeed]: G.ChangeAPIncreaseSpeed,
  [Action.ConvertVoltageUp]: G.ConvertVoltageUp, [Action.MentalHeartInduce]: H.MentalHeartInduce, [Action.ComboInduce]: H.ComboInduce,
  [Action.ChangeHeartLimit]: H.ChangeHeartLimit, [Action.StopVoltageIncrease]: G.StopVoltageIncrease,
  [Action.GetAdditionalHeart]: H.GetAdditionalHeart, [Action.TokenCard]: C.TokenCard, [Action.ChangeDeckSkillCost]: C.ChangeDeckSkillCost,
  [Action.LoveUpAdditionalBuff]: H.LoveUpAdditionalBuff, [Action.AddVoltageAdditionalBuff]: H.AddVoltageAdditionalBuff,
  [Action.RecoverMentalAdditionalBuff]: H.RecoverMentalAdditionalBuff, [Action.MentalBarrierAdditionalBuff]: H.MentalBarrierAdditionalBuff,
  [Action.DisableMentalDown]: G.DisableMentalDown, [Action.ChangeMode]: C.ChangeMode, [Action.ModeSkillChange]: C.ModeSkillChange,
  [Action.ChangeVoltageLevel]: G.ChangeVoltageLevel, [Action.BoostTokenCard]: H.BoostTokenCard, [Action.InfinityGauge]: G.InfinityGauge,
  [Action.SkillCoolTime]: C.SkillCoolTime, [Action.InduceSkillEffect]: H.InduceSkillEffect, [Action.UseAllHandSkill]: C.UseAllHand,
  [Action.SwitchTokenCardDeck]: C.SwitchTokenCardDeck, [Action.IngameMissionSkill]: C.IngameMission,
  [Action.ModeChangeInduce]: C.ModeChangeInduce, [Action.ProxySkill]: C.ProxySkill, [Action.ChangeBeatHeartValue]: H.ChangeBeatHeartValue,
  [Action.ChangeMoodValue]: G.ChangeMoodValue, [Action.ChangeHeartLimitBoost]: H.ChangeHeartLimitBoost,
  [Action.ChangeMoodValueBoost]: H.ChangeMoodValueBoost, [Action.GenesisSkill]: G.GenesisSkill, [Action.SkillBoost]: H.SkillBoost,
  [Action.AddSpecialAppealTokenSkill]: C.AddSpecialAppealToken, [Action.ChangeHandCardToMax]: C.ChangeHandCardToMax,
  [Action.ResetSpecialAppealCount]: C.ResetSpecialAppealCount, [Action.MentalShield]: G.MentalShield,
  [Action.ProxySkillForcedActivation]: C.ProxyForcedActivation, [Action.FixedParameterExtend]: G.FixedParameterExtend,
  [Action.DrawSuccessInduce]: T.DrawSuccessInduce, [Action.OnDrawInduce]: T.OnDrawInduce, [Action.HandInduce]: T.HandInduce,
  [Action.HandPermanent]: T.HandPermanent, [Action.UseInduce]: T.UseInduce, [Action.UseCountInduce]: T.UseCountInduce,
  [Action.EffectInduce]: T.EffectInduce, [Action.CardMoveInduce]: T.CardMoveInduce,
});

export { type Effect, createEffect, isPorted } from "./effect.ts";
