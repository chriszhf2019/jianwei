import type {
  NewsArticle,
  PredictionContract,
} from "../types";
import { projectDecisionCases, type DecisionCaseProjection } from "../utils/decisionCaseProjection";
import { serverCorpus } from "./corpus";
import { getUserPreferences, listPredictionContracts } from "./database";

export function loadDecisionCaseProjection(userId: string): DecisionCaseProjection {
  const preferences = getUserPreferences(userId);
  return projectDecisionCases({
    ownerUserId: userId,
    articles: serverCorpus as NewsArticle[],
    preferencesPayload: preferences.payload,
    predictionContracts: listPredictionContracts(userId) as PredictionContract[],
    preferencesVersion: preferences.version,
  });
}
