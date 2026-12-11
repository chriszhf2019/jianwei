/**
 * 宽松 JSON 解析：允许 ```json 包裹、或 JSON 之后夹带说明文字/重复对象。
 *
 * 模型（尤其 DeepSeek json_object 模式）偶尔会在合法 JSON 之后追加内容，
 * 直接 JSON.parse 会报 “Unexpected non-whitespace character after JSON”。
 * 这里用括号配平，从第一个 `{` 找到匹配的 `}`，只截取主 JSON。
 */

export function parseJsonLoose(raw: string): any {
  const text = String(raw || "");
  try {
    return JSON.parse(text);
  } catch {
    /* fall through */
  }
  const cleaned = text.replace(/```json|```/g, "").trim();
  const start = cleaned.indexOf("{");
  if (start < 0) throw new Error("no_json_object");

  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = start; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth += 1;
    } else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return JSON.parse(cleaned.slice(start, i + 1));
      }
    }
  }

  // A long structured response can hit the provider output limit mid-property.
  // Keep every complete top-level property before the unfinished tail and close
  // the root object, so useful fields are not discarded as one empty result.
  const salvageStack: string[] = [];
  let salvageInString = false;
  let salvageEscaped = false;
  let lastSafeComma = -1;
  let lastSafeStack: string[] = [];
  for (let i = start; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (salvageInString) {
      if (salvageEscaped) {
        salvageEscaped = false;
      } else if (ch === "\\") {
        salvageEscaped = true;
      } else if (ch === '"') {
        salvageInString = false;
      }
      continue;
    }
    if (ch === '"') {
      salvageInString = true;
    } else if (ch === "{" || ch === "[") {
      salvageStack.push(ch);
    } else if (ch === "}" || ch === "]") {
      salvageStack.pop();
    } else if (ch === "," && salvageStack.length > 0) {
      lastSafeComma = i;
      lastSafeStack = [...salvageStack];
    }
  }
  if (lastSafeComma > start) {
    const closers = lastSafeStack
      .slice()
      .reverse()
      .map((open) => (open === "{" ? "}" : "]"))
      .join("");
    const candidate = `${cleaned.slice(start, lastSafeComma).trimEnd()}${closers}`;
    try {
      return JSON.parse(candidate);
    } catch {
      /* fall through to the explicit parse error */
    }
  }
  throw new Error("unbalanced_json");
}
