import assert from "node:assert/strict";
import { test } from "node:test";
import { parseOutline } from "./import.ts";

test("parseOutline converts pasted spreadsheet rows into a chapter tree", () => {
  const result = parseOutline([
    "대단원\t중단원\t소단원\t페이지",
    "고체지구\t판 구조론\t지진과 화산\t10-12",
    "\t판 구조론\t판의 경계\t13쪽",
    "\t대기와 해양\t해수의 성질\tp. 20",
  ].join("\n"));

  assert.deepEqual(result.nodes, [
    {
      title: "고체지구",
      range: "",
      level: 1,
      children: [
        {
          title: "판 구조론",
          range: "",
          level: 2,
          children: [
            { title: "지진과 화산", range: "10-12", level: 3, children: [] },
            { title: "판의 경계", range: "13", level: 3, children: [] },
          ],
        },
        {
          title: "대기와 해양",
          range: "",
          level: 2,
          children: [
            { title: "해수의 성질", range: "20", level: 3, children: [] },
          ],
        },
      ],
    },
  ]);
});

test("parseOutline infers levels from common outline markers", () => {
  const result = parseOutline([
    "Ⅰ. 문학의 본질",
    "1. 문학의 기능",
    "(1) 작품 감상 p. 10-12",
    "Ⅱ. 독서와 문법",
  ].join("\n"));

  assert.deepEqual(result.nodes, [
    {
      title: "문학의 본질",
      range: "",
      level: 1,
      children: [
        {
          title: "문학의 기능",
          range: "",
          level: 2,
          children: [
            { title: "작품 감상", range: "10-12", level: 3, children: [] },
          ],
        },
      ],
    },
    {
      title: "독서와 문법",
      range: "",
      level: 1,
      children: [],
    },
  ]);
});

test("parseOutline keeps simple numbered lines as large chapters", () => {
  const result = parseOutline("1. 고체지구\n2. 대기와 해양\n3. 생명 시스템");

  assert.deepEqual(
    result.nodes.map((node) => [node.title, node.level]),
    [
      ["고체지구", 1],
      ["대기와 해양", 1],
      ["생명 시스템", 1],
    ],
  );
});

test("parseOutline uses dotted numbers as nested levels", () => {
  const result = parseOutline("1. 고체지구\n1.1 판 구조론\n1.1.1 지진과 화산");

  assert.equal(result.nodes[0]?.title, "고체지구");
  assert.equal(result.nodes[0]?.children[0]?.title, "판 구조론");
  assert.equal(result.nodes[0]?.children[0]?.children[0]?.title, "지진과 화산");
});

// 2026-08-27 감사(A-6): `splitTableCells`가 쉼표 하나만 있어도 CSV 행을 만들고, 예전 판정은
// 탭도 헤더도 없이 2줄이기만 하면 표 모드로 들어갔다. 그래서 평범한 목차가 "첫 셀 → 둘째 셀"
// 계층으로 뒤집혔다. 쉼표로만 나뉜 입력은 명시 헤더가 있을 때만 표로 본다.
test("parseOutline treats comma-only lines without a header as an outline", () => {
  const result = parseOutline("1. 자연수, 정수\n2. 유리수, 실수");

  assert.deepEqual(
    result.nodes.map((node) => [node.title, node.level, node.children.length]),
    [
      ["자연수, 정수", 1, 0],
      ["유리수, 실수", 1, 0],
    ],
  );
});

test("parseOutline still parses comma-separated tables that declare a header", () => {
  const result = parseOutline([
    "대단원,소단원,페이지",
    "고체지구,지진과 화산,10-12",
    "고체지구,판의 경계,13",
  ].join("\n"));

  assert.equal(result.nodes.length, 1);
  assert.equal(result.nodes[0]!.title, "고체지구");
  assert.deepEqual(
    result.nodes[0]!.children.map((child) => child.title),
    ["지진과 화산", "판의 경계"],
  );
});

test("parseOutline keeps tab-separated tables even without a header", () => {
  const result = parseOutline("고체지구\t지진과 화산\n고체지구\t판의 경계");

  assert.equal(result.nodes.length, 1);
  assert.equal(result.nodes[0]!.title, "고체지구");
  assert.equal(result.nodes[0]!.children.length, 2);
});

// 2026-08-29 감사(A-6 MINOR): 이전 판정은 `lines.every(line => line.includes(","))`라
// 쉼표 없는 줄이 하나만 섞여도 우회됐다. 그 줄은 `tableRows` 필터에서 조용히 사라지고
// 나머지 줄만 "첫 셀 → 둘째 셀" 계층으로 뒤집혔다.
test("parseOutline: 쉼표 없는 줄이 섞이면 표 모드로 새지 않는다", () => {
  const result = parseOutline("1. 자연수, 정수\n2. 유리수, 실수\n3. 방정식");

  // 세 줄 모두 살아 있어야 한다 — 예전에는 `3. 방정식`이 통째로 사라졌다.
  assert.deepEqual(
    result.nodes.map((node) => [node.title, node.level, node.children.length]),
    [
      ["자연수, 정수", 1, 0],
      ["유리수, 실수", 1, 0],
      ["방정식", 1, 0],
    ],
  );
});

test("parseOutline: 헤더 없는 여러 칸 공백 표는 열 수가 같을 때만 표로 본다", () => {
  const uniform = parseOutline("고체지구  지진과 화산\n고체지구  판의 경계");
  assert.equal(uniform.nodes.length, 1);
  assert.equal(uniform.nodes[0]!.title, "고체지구");
  assert.equal(uniform.nodes[0]!.children.length, 2);

  // 열 수가 줄마다 다르면 표가 아니다 — outline 파서로 넘어가 두 줄이 모두 살아남고,
  // 첫 줄이 "고체지구 → 지진과 화산" 계층으로 쪼개지지도 않는다.
  const ragged = parseOutline("고체지구  지진과 화산\n대기와 해양");
  const titles: string[] = [];
  const walk = (nodes: { title: string; children: { title: string; children: unknown[] }[] }[]) => {
    for (const node of nodes) {
      titles.push(node.title);
      walk(node.children as never);
    }
  };
  walk(ragged.nodes as never);
  assert.deepEqual(titles, ["고체지구 지진과 화산", "대기와 해양"]);
});

test("parseOutline understands English markers (Phase / Week)", () => {
  const result = parseOutline([
    "Phase 1: Kickoff",
    "Week 1: Collect requirements",
    "Week 2: Configure environment",
    "Phase 2: Customer review",
    "Week 3",
  ].join("\n"));

  assert.deepEqual(
    result.nodes.map((n) => [n.title, n.level, n.children.map((c) => c.title)]),
    [
      ["Kickoff", 1, ["Collect requirements", "Configure environment"]],
      ["Customer review", 1, ["Week 3"]],
    ],
  );
});

test("parseOutline maps English table headers", () => {
  const result = parseOutline(["Part\tSection\tTopic\tPages", "Basics\tSetup\tInstall\t3-5", "Basics\tSetup\tConfigure\t6"].join("\n"));
  const topics = result.nodes[0]?.children[0]?.children ?? [];
  assert.deepEqual(topics.map((n) => [n.title, n.range]), [["Install", "3-5"], ["Configure", "6"]]);
});

test("parseOutline reports a code (not prose) when nothing is found", () => {
  assert.deepEqual(parseOutline("목차").warnings, ["no_outline_found"]);
  assert.deepEqual(parseOutline("").nodes, []);
});

test("parseOutline keeps title text that merely looks like a page marker", () => {
  const titles = (text: string) => parseOutline(text).nodes.map((n) => [n.title, n.range]);
  assert.deepEqual(titles("Phase P1"), [["Phase P1", ""]]);
  assert.deepEqual(titles("Group P2"), [["Group P2", ""]]);
  assert.deepEqual(titles("Configuration TEXT-5P1"), [["Configuration TEXT-5P1", ""]]);
  assert.deepEqual(titles("Release v2 p10"), [["Release v2 p10", ""]], "a bare p10 is a title, not a page");
  assert.deepEqual(titles("Intro (p.3)"), [["Intro", "3"]]);
  assert.deepEqual(titles("Intro [p3]"), [["Intro", "3"]]);
  assert.deepEqual(titles("Intro (10-12쪽)"), [["Intro", "10-12"]]);
  assert.deepEqual(titles("Intro pp. 3-5"), [["Intro", "3-5"]]);
  assert.deepEqual(titles("Intro 13쪽"), [["Intro", "13"]]);
  assert.deepEqual(titles("Intro 13p"), [["Intro", "13"]]);
  assert.deepEqual(titles("Chapter 7"), [["Chapter 7", ""]]);
});
