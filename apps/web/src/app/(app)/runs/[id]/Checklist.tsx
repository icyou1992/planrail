"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toggleAction } from "../../../actions";

type Item = { unitId: string; title: string; startDate: string; dueDate: string; done: boolean; locked: boolean };

export function Checklist({ runId, items, doneLabel }: { runId: string; items: Item[]; doneLabel: string }) {
  const router = useRouter();
  const [, start] = useTransition();
  // 눌렀을 때 바로 바뀌어 보이게 로컬 값을 먼저 바꾸고, 서버가 거절하면 되돌린다.
  const [local, setLocal] = useState<Record<string, boolean>>({});
  const doneOf = (i: Item) => local[i.unitId] ?? i.done;

  const toggle = (i: Item, done: boolean) => {
    setLocal((m) => ({ ...m, [i.unitId]: done }));
    start(async () => {
      const res = await toggleAction({ runId, unitId: i.unitId, done });
      if (!res.ok) setLocal((m) => ({ ...m, [i.unitId]: !done }));
      router.refresh();
    });
  };

  return (
    <ul className="list checklist">
      {items.map((i) => (
        <li key={i.unitId}>
          <label className="inline">
            <input type="checkbox" checked={doneOf(i)} aria-label={`${doneLabel}: ${i.title}`} onChange={(e) => toggle(i, e.target.checked)} />
            <span className={doneOf(i) ? "struck" : ""}>{i.title}</span>
          </label>
          <span className="muted"> {i.startDate} → {i.dueDate}{i.locked ? " 🔒" : ""}</span>
        </li>
      ))}
    </ul>
  );
}
