"use client";

import { useState, useTransition } from "react";
import type { SplitSpec } from "@planrail/schedule";
import { previewAction, saveTemplateAction, type PreviewState } from "../../../actions";

type Props = { labels: Record<string, string>; initial?: { id: string; name: string; outlineText: string; split: SplitSpec } };

/** 새 템플릿과 템플릿 편집이 같은 폼을 쓴다. */
export function TemplateForm({ labels, initial }: Props) {
  const start0 = initial?.split;
  const [name, setName] = useState(initial?.name ?? "");
  const [outlineText, setOutlineText] = useState(initial?.outlineText ?? "");
  const [mode, setMode] = useState<"level" | "equal">(start0?.mode === "equal" ? "equal" : "level");
  const [level, setLevel] = useState<1 | 2 | 3>(start0?.mode === "level" ? start0.level : 3);
  const [count, setCount] = useState(start0?.mode === "equal" ? start0.count : 4);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();

  const split = (): SplitSpec => (mode === "level" ? { mode: "level", level } : { mode: "equal", count });
  const changed = () => { setPreview(null); setMessage(null); };

  const runPreview = () =>
    start(async () => {
      setMessage(null);
      setPreview(await previewAction({ outlineText, split: split() }));
    });

  const save = () =>
    start(async () => {
      setMessage(null);
      const res = await saveTemplateAction({ id: initial?.id, name, outlineText, split: split() });
      if (res?.error) setMessage({ error: true, text: labels[res.error] ?? labels.errInvalid ?? "" });
      else if (res?.saved) setMessage({ error: false, text: labels.saved ?? "" });
    });

  const hidden = preview && preview.ok ? preview.count - preview.shown : 0;

  return (
    <div className="stack card">
      {!initial && (
        <>
          <p className="muted">{labels.newTemplateHelp}</p>
          <button type="button" className="secondary" style={{ alignSelf: "flex-start" }} disabled={outlineText.trim() !== ""} onClick={() => { setName((n) => n || (labels.exampleName ?? "")); setOutlineText(labels.exampleText ?? ""); changed(); }}>
            {labels.example}
          </button>
        </>
      )}
      <label>
        {labels.templateName}
        <input value={name} onChange={(e) => { setName(e.target.value); setMessage(null); }} name="name" maxLength={120} />
      </label>
      <label>
        {labels.outline}
        <textarea value={outlineText} onChange={(e) => { setOutlineText(e.target.value); changed(); }} name="outline" rows={12} spellCheck={false} />
        <small className="muted">{labels.outlineHelp}</small>
      </label>
      <details open={mode !== "level" || level !== 3 ? true : undefined}>
        <summary>{labels.advancedSplit}</summary>
      <fieldset className="row">
        <legend>{labels.splitMode}</legend>
        <label className="inline"><input type="radio" name="mode" checked={mode === "level"} onChange={() => { setMode("level"); changed(); }} /> {labels.splitLevel}</label>
        <select aria-label={labels.splitLevel} value={level} disabled={mode !== "level"} onChange={(e) => { setLevel(Number(e.target.value) as 1 | 2 | 3); changed(); }}>
          <option value={1}>{labels.level1}</option>
          <option value={2}>{labels.level2}</option>
          <option value={3}>{labels.level3}</option>
        </select>
        <label className="inline"><input type="radio" name="mode" checked={mode === "equal"} onChange={() => { setMode("equal"); changed(); }} /> {labels.splitEqual}</label>
        <input aria-label={labels.parts} type="number" min={1} max={200} value={count} disabled={mode !== "equal"} onChange={(e) => { setCount(Number(e.target.value)); changed(); }} style={{ width: "5rem" }} />
      </fieldset>
      </details>
      <div className="row">
        <button type="button" className="secondary" onClick={runPreview} disabled={pending || outlineText.trim() === ""}>{labels.preview}</button>
        <button type="button" onClick={save} disabled={pending || name.trim() === "" || outlineText.trim() === ""}>{labels.save}</button>
      </div>
      {message && <p role={message.error ? "alert" : "status"} className={message.error ? "error" : "notice"}>{message.text}</p>}
      {preview && preview.ok && (
        <section aria-label="preview" data-testid="preview">
          <p><strong>{(labels.unitsPreview ?? "").replace("{n}", String(preview.count))}</strong></p>
          <ul className="list">{preview.lines.map((l, i) => <li key={i} style={{ paddingLeft: l.depth * 20 }}>{l.phase ? <strong>{l.title}</strong> : l.title}</li>)}</ul>
          {hidden > 0 && <p className="muted">{(labels.moreUnits ?? "").replace("{n}", String(hidden))}</p>}
        </section>
      )}
      {preview && !preview.ok && <p role="alert" className="error">{labels[preview.error] ?? labels.errInvalid}</p>}
    </div>
  );
}
