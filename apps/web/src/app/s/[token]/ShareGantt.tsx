"use client";

import { useEffect, useRef, useState } from "react";
import { toDayNumber } from "@planrail/schedule";
import type { PublicGantt } from "../../../server/share";
import { Chart, rangeOf, type ChartRow } from "../../gantt/Chart";

/** 읽기 전용 간트. publicView() 가 준 값만 그린다. 좁은 화면에서는 CSS 로 숨기고 목록만 보인다. */
export function ShareGantt({ gantt, locale, labels }: { gantt: PublicGantt; locale: "en" | "ko"; labels: { name: string; planEnd: string } }) {
  // 오늘 선은 보는 사람의 날짜로 긋는다(서버는 UTC 라 새벽에 하루 어긋난다).
  const [today, setToday] = useState<number | null>(null);
  useEffect(() => {
    const d = new Date();
    setToday(toDayNumber(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`));
  }, []);
  const endDay = toDayNumber(gantt.endDate);
  const holidays = gantt.holidays.map(toDayNumber);
  const rows: ChartRow[] = gantt.rows.map((r) => ({
    key: r.id,
    testId: `share-row-${r.id}`,
    className: r.kind,
    holidays,
    endDay,
    label: (
      <div className="tl-cells">
        <span className="tl-name" style={{ paddingLeft: r.depth * 14 }}>{r.kind === "milestone" ? "◆ " : ""}{r.title}</span>
      </div>
    ),
    bars: [{
      key: r.id,
      kind: r.kind,
      start: toDayNumber(r.startDate),
      due: toDayNumber(r.dueDate),
      title: `${r.title}\n${r.startDate} → ${r.dueDate}`,
      progress: r.progress,
      over: r.progress < 100 && toDayNumber(r.dueDate) > endDay ? Math.max(toDayNumber(r.startDate), endDay + 1) : undefined,
      done: r.progress === 100,
      baseline: gantt.showBaseline && r.baselineDue ? { start: toDayNumber(r.baselineStart), due: toDayNumber(r.baselineDue) } : null,
    }],
  }));
  const { min, max } = rangeOf(rows);
  // 받는 사람은 확대 버튼이 없다. 시작부터 종료일까지가 가로 스크롤 없이 보이게 하루 폭을 맞춘다.
  const box = useRef<HTMLDivElement>(null);
  const [dayW, setDayW] = useState(18);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => {
      const label = parseFloat(getComputedStyle(el).getPropertyValue("--tl-label")) || 0;
      if (el.clientWidth) setDayW(Math.max(2, Math.min(18, (el.clientWidth - label) / (max - min + 1))));
    };
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, [min, max]);
  return (
    <div ref={box} className="tl-scroll share-gantt" data-testid="share-gantt">
      <Chart rows={rows} links={gantt.links.map((l) => ({ key: `${l.from}-${l.to}`, from: l.from, to: l.to, bad: false, title: "" }))} min={min} max={max} dayW={dayW} locale={locale} today={today} endLabel={labels.planEnd} head={<div className="tl-cells"><span className="tl-name">{labels.name}</span></div>} />
    </div>
  );
}
