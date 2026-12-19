export type OutlineLevel = 1 | 2 | 3;

export type OutlineNode = {
  title: string;
  /** 쪽 범위·주차 범위 같은 위치 표기. 없으면 빈 문자열. */
  range: string;
  level: OutlineLevel;
  children: OutlineNode[];
};

/** 화면 언어와 무관하게 코드로 낸다. 문구는 화면 쪽 메시지 파일이 맡는다. */
export type OutlineWarning = "no_outline_found";

export type OutlineImportResult = {
  nodes: OutlineNode[];
  warnings: OutlineWarning[];
};

type ParsedLine = {
  raw: string;
  indent: number;
  title: string;
  range: string;
  marker: MarkerKind;
  explicitDepth: number | null;
};

type MarkerKind =
  | "none"
  | "explicit-large"
  | "explicit-medium"
  | "explicit-small"
  | "path"
  | "chapter"
  | "roman"
  | "numeric"
  | "paren"
  | "circled"
  | "korean"
  | "bullet";

const LEVELS: OutlineLevel[] = [1, 2, 3];
function levelOf(depth: number): OutlineLevel {
  return (Math.min(Math.max(depth, 0), LEVELS.length - 1) + 1) as OutlineLevel;
}

const CIRCLED_NUMBERS = "①②③④⑤⑥⑦⑧⑨⑩⑪⑫⑬⑭⑮⑯⑰⑱⑲⑳";

export function parseOutline(input: string): OutlineImportResult {
  const lines = normalizeInput(input);
  if (lines.length === 0) return { nodes: [], warnings: [] };

  const table = parseTableLines(lines);
  if (table.nodes.length > 0) return table;

  return parseOutlineLines(lines);
}

function normalizeInput(input: string) {
  return input
    .replace(/\r/g, "")
    .replace(/\u00a0/g, " ")
    .split("\n")
    .map((line) => line.replace(/\s+$/g, ""))
    .filter((line) => line.trim().length > 0);
}

function parseTableLines(lines: string[]): OutlineImportResult {
  const rows = lines.map(splitTableCells);
  const tableRows = rows.filter((row) => row.length > 1 && row.some((cell) => cell.trim()));
  if (tableRows.length === 0) return { nodes: [], warnings: [] };

  const usesTabs = lines.some((line) => line.includes("\t"));
  const firstRow = (tableRows[0] ?? []).map((cell) => cell.trim().toLowerCase());
  const hasHeader = firstRow.some(isHeaderCell);
  // 2026-08-27 감사(A-6): 예전에는 탭도 헤더도 없이 **행이 2줄 이상이기만 하면** 표로 봤다.
  // `splitTableCells`가 쉼표 하나만 있어도 CSV 행을 만들기 때문에, 평범한 목차 두 줄
  // (`1. 자연수, 정수` / `2. 유리수, 실수`)이 형제 단원이 아니라 "첫 셀 → 둘째 셀" 계층으로
  // 잘못 파싱됐다. 탭은 스프레드시트에서 붙여넣은 명백한 표 신호이므로 그대로 두고,
  // 그 밖에는 **모든 비빈 줄이 같은 표 구조를 가질 때만** implicit table을 허용한다.
  //
  // 2026-08-29 감사(A-6 MINOR): 이전 판정(`lines.every(line => line.includes(","))`)은
  // 쉼표 없는 줄이 하나만 섞여도 우회됐다 — `1. 자연수, 정수` / `2. 유리수, 실수` / `3. 방정식`은
  // 앞 두 줄만 tableRows가 되어 표로 파싱되고 `3. 방정식`은 통째로 사라졌다.
  // "일부 줄만 표처럼 생겼다"는 표의 증거가 아니라 표가 아니라는 증거다.
  if (!usesTabs && !hasHeader && !isUniformImplicitTable(lines, rows)) {
    return { nodes: [], warnings: [] };
  }

  const mapping = hasHeader ? mapHeaderColumns(firstRow) : mapImplicitColumns(tableRows[0] ?? []);

  if (!mapping || mapping.titleColumns.length === 0) return { nodes: [], warnings: [] };

  const dataRows = hasHeader ? tableRows.slice(1) : tableRows;
  const roots: OutlineNode[] = [];
  const pathNodes = new Map<string, OutlineNode>();
  const currentPath: string[] = [];
  const warnings: OutlineWarning[] = [];

  for (const row of dataRows) {
    const titles = mapping.titleColumns.map((column) => cleanTitleCell(row[column] ?? ""));
    const range = mapping.pageColumn === null ? "" : cleanPageRange(row[mapping.pageColumn] ?? "");

    let deepestChanged = -1;
    titles.forEach((title, index) => {
      if (!title) return;
      currentPath[index] = title;
      currentPath.length = index + 1;
      deepestChanged = index;
    });

    const path = currentPath.slice(0, Math.min(currentPath.length, LEVELS.length));
    if (path.length === 0) continue;

    const deepestIndex = Math.max(0, Math.min(deepestChanged === -1 ? path.length - 1 : deepestChanged, path.length - 1));
    addPathToTree(roots, pathNodes, path, range, deepestIndex);
  }

  if (roots.length === 0) warnings.push("no_outline_found");
  return { nodes: roots, warnings };
}

/**
 * 탭도 명시 헤더도 없는 입력을 표로 볼지 판정한다(implicit table mode).
 *
 * 세 조건을 **모두** 만족할 때만 표다 — 하나라도 어긋나면 outline 파서에 맡긴다.
 *  1. 행이 2줄 이상이다(1줄짜리 "표"는 표가 아니다).
 *  2. 쉼표가 어느 줄에도 없다. 쉼표는 목차 본문(`자연수, 정수`)에 흔히 나오므로 헤더 없이는
 *     구분자의 증거가 되지 못한다. 스프레드시트에서 붙여넣은 진짜 CSV는 헤더를 함께 갖는다.
 *  3. 모든 비빈 줄이 같은 열 수로 쪼개진다. 어떤 줄은 1셀이고 어떤 줄은 2셀이면 1셀 줄은
 *     `tableRows` 필터에서 조용히 사라지고, 남은 줄만 계층으로 뒤집힌다.
 */
function isUniformImplicitTable(lines: string[], rows: string[][]): boolean {
  if (rows.length < 2) return false;
  if (lines.some((line) => line.includes(","))) return false;
  return rows.every((row) => row.length >= 2 && row.length === rows[0]?.length);
}

function splitTableCells(line: string) {
  if (line.includes("\t")) return line.split("\t").map((cell) => cell.trim());
  if (line.includes(",")) return splitCsvLine(line).map((cell) => cell.trim());
  return line.trim().split(/\s{2,}/).map((cell) => cell.trim());
}

function splitCsvLine(line: string) {
  const cells: string[] = [];
  let current = "";
  let quoted = false;

  for (let i = 0; i < line.length; i += 1) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') {
        current += '"';
        i += 1;
      } else {
        quoted = !quoted;
      }
      continue;
    }
    if (char === "," && !quoted) {
      cells.push(current);
      current = "";
      continue;
    }
    current += char;
  }
  cells.push(current);
  return cells;
}

function isHeaderCell(cell: string) {
  return /(대단원|중단원|소단원|단원명|목차|페이지|쪽|page|chapter|part|phase|section|module|topic|step|title|range|unit)/i.test(cell);
}

function mapHeaderColumns(row: string[]) {
  let largeColumn = null as number | null;
  let mediumColumn = null as number | null;
  let smallColumn = null as number | null;
  let pageColumn = null as number | null;

  row.forEach((cell, index) => {
    if (/(페이지|쪽|page|pages|p\.|range)/i.test(cell)) pageColumn = index;
    else if (/(대단원|큰단원|major|large|chapter|part|phase)/i.test(cell)) largeColumn = index;
    else if (/(중단원|middle|section|module)/i.test(cell)) mediumColumn = index;
    else if (/(소단원|세부|학습내용|내용|small|topic|step|task)/i.test(cell)) smallColumn = index;
    else if (/(목차|단원명|unit)/i.test(cell) && largeColumn === null) largeColumn = index;
  });

  const titleColumns = [largeColumn, mediumColumn, smallColumn].filter((column): column is number => column !== null);
  return { titleColumns, pageColumn };
}

function mapImplicitColumns(row: string[]) {
  if (row.length < 2) return null;

  let pageColumn = null as number | null;
  if (isPageCell(row[row.length - 1] ?? "")) pageColumn = row.length - 1;

  const titleColumns = row
    .map((_, index) => index)
    .filter((index) => index !== pageColumn)
    .slice(0, LEVELS.length);

  return { titleColumns, pageColumn };
}

function parseOutlineLines(lines: string[]): OutlineImportResult {
  const parsedLines = lines
    .map(parseLine)
    .filter((line) => line.title && !isOutlineHeader(line.title));

  if (parsedLines.length === 0) return { nodes: [], warnings: ["no_outline_found"] };

  const indentDepths = createIndentDepths(parsedLines);
  const styleDepths = new Map<MarkerKind, number>();
  const roots: OutlineNode[] = [];
  const stack: OutlineNode[] = [];

  for (const line of parsedLines) {
    const indentDepth = indentDepths.get(line.indent);
    const depth = clampDepth(
      indentDepth !== undefined && indentDepth > 0
        ? indentDepth
        : inferLineDepth(line, stack, styleDepths),
    );
    const node: OutlineNode = {
      title: line.title,
      range: line.range,
      level: levelOf(depth),
      children: [],
    };

    if (depth === 0 || stack.length === 0) {
      roots.push(node);
    } else {
      const parent = stack[Math.min(depth - 1, stack.length - 1)];
      if (parent) parent.children.push(node);
      else roots.push(node);
    }
    stack[depth] = node;
    stack.length = depth + 1;
  }

  return { nodes: roots, warnings: roots.length ? [] : ["no_outline_found"] };
}

function parseLine(raw: string): ParsedLine {
  const indent = raw.match(/^\s*/)?.[0].replace(/\t/g, "  ").length ?? 0;
  const withoutPage = extractPageRange(raw.trim());
  const stripped = stripLeadingMarker(withoutPage.title.trim());

  return {
    raw,
    indent,
    title: normalizeTitle(stripped.title),
    range: withoutPage.range,
    marker: stripped.marker,
    explicitDepth: stripped.explicitDepth,
  };
}

function stripLeadingMarker(title: string): { title: string; marker: MarkerKind; explicitDepth: number | null } {
  const explicit = title.match(/^(대단원|중단원|소단원)\s*\d*\s*[.)．、:：-]?\s*/);
  if (explicit) {
    const marker = explicit[1] === "대단원" ? "explicit-large" : explicit[1] === "중단원" ? "explicit-medium" : "explicit-small";
    return {
      title: title.slice(explicit[0].length),
      marker,
      explicitDepth: marker === "explicit-large" ? 0 : marker === "explicit-medium" ? 1 : 2,
    };
  }

  const english = title.match(/^(chapter|part|phase|module|section|lesson|week|step)\s+\d+\s*[.)．、:：–—-]?\s*/i);
  if (english) {
    const word = (english[1] ?? "").toLowerCase();
    const depth = word === "chapter" || word === "part" || word === "phase" || word === "module" ? 0 : 1;
    const rest = title.slice(english[0].length);
    // "Week 2" 처럼 이름 없이 표지만 있는 줄은 표지를 제목으로 남긴다(줄이 통째로 사라지지 않게).
    return { title: rest.trim() ? rest : title, marker: depth === 0 ? "explicit-large" : "explicit-medium", explicitDepth: depth };
  }

  const chapter = title.match(/^제?\s*\d+\s*(장|단원|과)\s*[.)．、:：-]?\s*/);
  if (chapter) return { title: title.slice(chapter[0].length), marker: "chapter", explicitDepth: 0 };

  const path = title.match(/^(\d+(?:\.\d+){1,})\s*[.)．、:：-]?\s*/);
  if (path) {
    const depth = (path[1] ?? "").split(".").length - 1;
    return { title: title.slice(path[0].length), marker: "path", explicitDepth: depth };
  }

  const roman = title.match(/^([ivxlcdm]+|[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]+)\s*[.)．、:：-]\s*/i);
  if (roman) return { title: title.slice(roman[0].length), marker: "roman", explicitDepth: 0 };

  const paren = title.match(/^\(?\d+\)\s*/);
  if (paren) return { title: title.slice(paren[0].length), marker: "paren", explicitDepth: null };

  const numeric = title.match(/^\d+\s*[.)．、:：-]\s*/);
  if (numeric) return { title: title.slice(numeric[0].length), marker: "numeric", explicitDepth: null };

  const circled = title.match(new RegExp(`^[${CIRCLED_NUMBERS}]\\s*`));
  if (circled) return { title: title.slice(circled[0].length), marker: "circled", explicitDepth: null };

  const korean = title.match(/^[가-힣]\s*[.)．、:：-]\s*/);
  if (korean) return { title: title.slice(korean[0].length), marker: "korean", explicitDepth: null };

  const bullet = title.match(/^[•·*+-]\s*/);
  if (bullet) return { title: title.slice(bullet[0].length), marker: "bullet", explicitDepth: null };

  return { title, marker: "none", explicitDepth: null };
}

function extractPageRange(title: string) {
  // 쪽수로 인정하는 표기만 좁게 읽는다. 책 목차에서는 "p10"이 흔하지만 일반 계획에서는
  // "Phase P1"·"Group P2"처럼 제목의 일부이므로, 점이 없는 맨 "p10"은 제목으로 남긴다.
  //   괄호:   "지진(p.10)" "지진 [p10]" "지진 (10쪽)"
  //   접두어: "지진 p. 10-12" "지진 pp. 3-5" "지진 쪽 3" "지진 페이지 3"
  //   접미어: "지진 13쪽" "지진 13페이지" "지진 13p"
  const range = String.raw`(\d+\s*(?:[-~–—]\s*\d+)?)`;
  const patterns = [
    new RegExp(String.raw`\s*[\[(]\s*(?:p{1,2}\.?|페이지|쪽)?\s*${range}\s*(?:쪽|페이지|p\.?)?\s*[\])]\s*$`, "i"),
    new RegExp(String.raw`(?:^|\s)(?:p{1,2}\.|페이지|쪽)\s*${range}\s*$`, "i"),
    new RegExp(String.raw`(?:^|\s)${range}\s*(?:쪽|페이지|p\.?)\s*$`, "i"),
  ];

  for (const pattern of patterns) {
    const match = title.match(pattern);
    if (!match) continue;
    return {
      title: title.slice(0, match.index).trim(),
      range: normalizePageRange(match[1] ?? ""),
    };
  }

  return { title, range: "" };
}

function inferLineDepth(
  line: ParsedLine,
  stack: OutlineNode[],
  styleDepths: Map<MarkerKind, number>,
) {
  if (line.explicitDepth !== null) return line.explicitDepth;

  if (line.marker !== "none") {
    const known = styleDepths.get(line.marker);
    if (known !== undefined) return known;

    const depth = defaultDepthForMarker(line.marker, stack);
    styleDepths.set(line.marker, depth);
    return depth;
  }

  return stack.length === 0 ? 0 : Math.min(stack.length, 2);
}

function defaultDepthForMarker(marker: MarkerKind, stack: OutlineNode[]) {
  if (marker === "chapter" || marker === "roman") return 0;
  if (marker === "path") return 0;
  if (marker === "paren" || marker === "circled" || marker === "korean" || marker === "bullet") {
    if (stack.length >= 2) return 2;
    if (stack.length >= 1) return 1;
    return 0;
  }
  if (marker === "numeric") return stack.length >= 1 ? 1 : 0;
  return stack.length === 0 ? 0 : Math.min(stack.length, 2);
}

function createIndentDepths(lines: ParsedLine[]) {
  const indents = Array.from(new Set(lines.map((line) => line.indent))).sort((a, b) => a - b);
  if (indents.length <= 1) return new Map<number, number>();
  return new Map(indents.map((indent, index) => [indent, clampDepth(index)]));
}

function addPathToTree(
  roots: OutlineNode[],
  pathNodes: Map<string, OutlineNode>,
  path: string[],
  range: string,
  pageDepth: number,
) {
  let parentKey = "";

  path.forEach((title, depth) => {
    const key = `${parentKey}/${normalizeKey(title)}`;
    let node = pathNodes.get(key);
    if (!node) {
      node = { title, range: "", level: levelOf(depth), children: [] };
      pathNodes.set(key, node);
      if (depth === 0) roots.push(node);
      else pathNodes.get(parentKey)!.children.push(node);
    }
    if (range && depth === pageDepth && !node.range) node.range = range;
    parentKey = key;
  });
}

function cleanTitleCell(cell: string) {
  const withoutPage = extractPageRange(cell.trim());
  return normalizeTitle(stripLeadingMarker(withoutPage.title).title);
}

function cleanPageRange(cell: string) {
  const trimmed = cell.trim();
  if (!trimmed) return "";
  if (isPageCell(trimmed)) {
    return normalizePageRange(trimmed.replace(/(?:p{1,2}\.?|페이지|쪽)/gi, ""));
  }
  return extractPageRange(trimmed).range;
}

function isPageCell(cell: string) {
  return /^\s*(?:p{1,2}\.?|페이지|쪽)?\s*\d+\s*(?:[-~–—]\s*\d+)?\s*(?:쪽|페이지|p\.?)?\s*$/i.test(cell);
}

function normalizeTitle(title: string) {
  return title
    .replace(/[|]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function normalizePageRange(range: string) {
  return range.replace(/\s+/g, "").replace(/[–—]/g, "-").replace(/~/g, "-").trim();
}

function normalizeKey(title: string) {
  return title.toLowerCase().replace(/\s+/g, " ").trim();
}

function clampDepth(depth: number) {
  if (depth < 0) return 0;
  if (depth > 2) return 2;
  return depth;
}

function isOutlineHeader(title: string) {
  return /^(목차|차례|table of contents)$/i.test(title);
}
