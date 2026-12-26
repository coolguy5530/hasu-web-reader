/** GameDefine.eActionType (dump.cs): every card effect, in the game's own numbers */
export const Action = {
  GetHeart: 1, LoveUpBuff: 2, BpUpBuff: 3, RecoverMental: 5, RegenMental: 6, MentalBarrier: 7, AddVoltage: 10,
  RegenVoltage: 11, Branch: 12, Reshuffle: 13, RecoverAP: 14, CardSearch: 15, HeartUp: 16, ChangeAP: 17,
  ChangeParamValue: 18, CardMove: 19, ChangeHandCardCount: 20, ChangeAPIncreaseSpeed: 21, ConvertVoltageUp: 22,
  MentalHeartInduce: 23, ComboInduce: 24, ChangeHeartLimit: 25, StopVoltageIncrease: 26, GetAdditionalHeart: 27,
  TokenCard: 28, ChangeDeckSkillCost: 29, LoveUpAdditionalBuff: 30, AddVoltageAdditionalBuff: 31,
  RecoverMentalAdditionalBuff: 32, MentalBarrierAdditionalBuff: 33, DisableMentalDown: 34, ChangeMode: 35,
  ModeSkillChange: 36, ChangeVoltageLevel: 37, BoostTokenCard: 38, InfinityGauge: 39, SkillCoolTime: 40,
  InduceSkillEffect: 41, UseAllHandSkill: 42, SwitchTokenCardDeck: 43, IngameMissionSkill: 44, ModeChangeInduce: 45,
  ProxySkill: 46, ChangeBeatHeartValue: 47, ChangeMoodValue: 48, ChangeHeartLimitBoost: 49, ChangeMoodValueBoost: 50,
  GenesisSkill: 51, SkillBoost: 52, AddSpecialAppealTokenSkill: 53, ChangeHandCardToMax: 54, ResetSpecialAppealCount: 55,
  MentalShield: 56, ProxySkillForcedActivation: 57, FixedParameterExtend: 58, DrawSuccessInduce: 901, OnDrawInduce: 902,
  HandInduce: 903, HandPermanent: 904, UseInduce: 905, UseCountInduce: 906, EffectInduce: 907, CardMoveInduce: 908,
} as const;
export const actionName = (a: number) => Object.entries(Action).find(([, v]) => v === a)?.[0] ?? `action ${a}`;

/** GameDefine.eSectionActionType */
export const SectionAction = {
  CompareLove: -999, ChangeVoltageLevel: 1001, ChangeMentalValue: 1002, ChangeMentalDecreaseSpeed: 1003,
  ChangeVoltageValue: 1004, ChangeVoltageIncreaseSpeed: 1005, ChangeBeatPoint: 1006, ChangeAddHeartCount: 1007,
  ChangeSkillValue: 1008, ChangeSkillIncreaseSpeed: 1009, MultiplyMoodValue: 1010, AddMoodValue: 1011, CardSearch: 1012,
  Reshuffle: 1013, ChangeSkillCost: 1014, ChangeHandCardCount: 1015, ChangeMode: 1016,
} as const;

/** GameDefine.eBoardState */
export const Board = { Deck: 1, Hand: 2, Graveyard: 3, Exclusion: 4, Extra: 5, Extra2: 6, Proxy: 7 } as const;
/** GameDefine.eDrawType */
export const Draw = { LiveStart: 0, UseSkill: 1, SubDeckStart: 2, Others: 3 } as const;
/** GameDefine.eMusicScoreKey */
export const ChartKey = { Heart: 1, Mood: 10, SectionChange: 20, MusicEnd: 99 } as const;
/** SkillModelConstants.EffectValue.DISPLAY_TIME_TYPE */
export const Lasts = { Msec: 1, Section: 2, FullEnd: 3 } as const;
