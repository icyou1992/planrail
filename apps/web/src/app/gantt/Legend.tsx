import type { Messages } from "../../lib/messages";

// 공유 화면도 쓰므로 «use client» 를 붙이지 않는다(붙이면 넘긴 문구 전체가 페이지에 실린다).
const LEGEND = [
  ["lg-task", "legWork"], ["lg-group", "legGroup"], ["lg-milestone", "legMilestone"], ["lg-done", "legDone"], ["lg-locked", "legLocked"],
  ["lg-baseline", "legBaseline"], ["lg-today", "legToday"], ["lg-end", "legEnd"], ["lg-over", "legOver"], ["lg-bad", "legBad"], ["lg-slip", "legSlip"],
] as const;

export function Legend({ labels, only }: { labels: Messages; only?: readonly string[] }) {
  return (
    <ul className="legend" aria-label={labels.legend}>
      {LEGEND.filter(([, key]) => !only || only.includes(key)).map(([swatch, key]) => (
        <li key={key}><span className={`lg ${swatch}`} aria-hidden="true" />{labels[key]}</li>
      ))}
    </ul>
  );
}

