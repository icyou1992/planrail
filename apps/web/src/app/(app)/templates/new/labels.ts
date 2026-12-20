import { messages, type Locale } from "../../../../lib/messages";

const KEYS = ["templateName", "outline", "outlineHelp", "splitMode", "splitLevel", "splitEqual", "level1", "level2", "level3", "parts", "preview", "save", "saved", "unitsPreview", "moreUnits", "errInvalid", "errEmptyOutline", "errNotFound", "errConflict", "newTemplateHelp", "example", "exampleName", "exampleText", "advancedSplit"] as const;

/** {n} 자리표시자를 남긴 원문 그대로 넘긴다(숫자는 화면에서 채운다). */
export function templateFormLabels(locale: Locale): Record<string, string> {
  return Object.fromEntries(KEYS.map((k) => [k, messages[locale][k]]));
}
