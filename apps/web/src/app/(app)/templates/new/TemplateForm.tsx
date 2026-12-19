"use client";

import { useState, useTransition } from "react";
import type { SplitSpec } from "@planrail/schedule";
import { createTemplateAction, previewAction, type PreviewState } from "../../../actions";

type Props = { labels: Record<string, string>; unitsLabel: string };

export function TemplateForm({ labels, unitsLabel }: Props) {
  const [name, setName] = useState("");
  const [outlineText, setOutlineText] = useState("");
  const [mode, setMode] = useState<"level" | "equal">("level");
  const [level, setLevel] = useState<1 | 2 | 3>(1);
  const [count, setCount] = useState(4);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const split = (): SplitSpec => (mode === "level" ? { mode: "level", level } : { mode: "equal", count });

  const runPreview = () =>
    start(async () => {
      setError(null);
      setPreview(await previewAction({ outlineText, split: split() }));
    });

  const save = () =>
    start(async () => {
      setError(null);
      const res = await createTemplateAction({ name, outlineText, split: split() });
      if (res?.error) setError(labels[res.error] ?? labels.errInvalid ?? "");
    });

  return (
    <div className="stack card">
      <label>
        {labels.templateName}
        <input value={name} onChange={(e) => setName(e.target.value)} name="name" maxLength={120} />
      </label>
      <label>
        {labels.outline}
        <textarea value={outlineText} onChange={(e) => { setOutlineText(e.target.value); setPreview(null); }} name="outline" rows={12} spellCheck={false} />
        <small className="muted">{labels.outlineHelp}</small>
      </label>
      <fieldset className="row">
        <legend>{labels.splitMode}</legend>
        <label className="inline"><input type="radio" name="mode" checked={mode === "level"} onChange={() => { setMode("level"); setPreview(null); }} /> {labels.splitLevel}</label>
        <select aria-label={labels.splitLevel} value={level} disabled={mode !== "level"} onChange={(e) => { setLevel(Number(e.target.value) as 1 | 2 | 3); setPreview(null); }}>
          <option value={1}>{labels.level1}</option>
          <option value={2}>{labels.level2}</option>
          <option value={3}>{labels.level3}</option>
        </select>
        <label className="inline"><input type="radio" name="mode" checked={mode === "equal"} onChange={() => { setMode("equal"); setPreview(null); }} /> {labels.splitEqual}</label>
        <input aria-label={labels.parts} type="number" min={1} max={200} value={count} disabled={mode !== "equal"} onChange={(e) => { setCount(Number(e.target.value)); setPreview(null); }} style={{ width: "5rem" }} />
      </fieldset>
      <div className="row">
        <button type="button" className="secondary" onClick={runPreview} disabled={pending || outlineText.trim() === ""}>{labels.preview}</button>
        <button type="button" onClick={save} disabled={pending || name.trim() === "" || outlineText.trim() === ""}>{labels.save}</button>
      </div>
      {error && <p role="alert" className="error">{error}</p>}
      {preview && preview.ok && (
        <section aria-label="preview" data-testid="preview">
          <p><strong>{unitsLabel.replace("0", String(preview.count))}</strong></p>
          <ol className="list">{preview.titles.map((x, i) => <li key={i}>{x}</li>)}</ol>
        </section>
      )}
      {preview && !preview.ok && <p role="alert" className="error">{labels[preview.error] ?? labels.errInvalid}</p>}
    </div>
  );
}
