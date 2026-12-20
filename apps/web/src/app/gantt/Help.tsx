"use client";

import { useEffect, useState } from "react";
import type { Messages } from "../../lib/messages";

const HOW = ["Move", "Due", "Group", "Link", "Edit", "Add"] as const;
/** 처음에는 펼쳐 두고, 접으면 그 선택을 이 브라우저에 기억한다. */
export function HowTo({ labels }: { labels: Messages }) {
  const [open, setOpen] = useState(true);
  useEffect(() => setOpen(window.localStorage.getItem("planrail-help") !== "closed"), []);
  return (
    <details
      className="howto"
      data-testid="howto"
      open={open}
      onToggle={(e) => {
        const next = e.currentTarget.open;
        setOpen(next);
        window.localStorage.setItem("planrail-help", next ? "open" : "closed");
      }}
    >
      <summary>{labels.howTitle}</summary>
      <dl>
        {HOW.map((k) => (
          <div key={k}><dt>{labels[`how${k}K`]}</dt><dd>{labels[`how${k}`]}</dd></div>
        ))}
      </dl>
    </details>
  );
}
