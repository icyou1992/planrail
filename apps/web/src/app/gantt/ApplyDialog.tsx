"use client";

import Link from "next/link";
import { startTransition, useActionState, useState } from "react";
import type { Messages } from "../../lib/messages";
import { assignAction, type FormState } from "../actions";
import { WorkDays } from "../WorkDays";

export type TemplateOption = { id: string; name: string; workDays: number[] };

/** 간트를 떠나지 않고 템플릿을 적용한다. 새 프로젝트 이름도 여기서 바로 넣을 수 있다. */
export function ApplyDialog({ templates, projects, labels, locale, onClose }: { templates: TemplateOption[]; projects: { id: string; name: string }[]; labels: Messages; locale: "en" | "ko"; onClose: () => void }) {
  const [state, formAction, pending] = useActionState(assignAction, {} as FormState);
  const [templateId, setTemplate] = useState(templates[0]?.id ?? "");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [names, setNames] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [holidays, setHolidays] = useState("");
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const tpl = templates.find((t) => t.id === templateId);
  return (
    <div className="panel" role="dialog" aria-label={labels.assign} data-testid="apply-dialog" onKeyDown={(e) => e.key === "Escape" && onClose()}>
      <div className="panel-head">
        <h2>{labels.assign}</h2>
        <button type="button" className="link x" aria-label={labels.close} title={labels.close} onClick={onClose}>×</button>
      </div>
      <p className="muted">{labels.applyHelp}</p>
      {!tpl ? (
        <>
          <p>{labels.noTemplates}</p>
          <p><Link className="button" href="/templates/new">{labels.newTemplate}</Link></p>
        </>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); const data = new FormData(e.currentTarget); startTransition(() => formAction(data)); }}>
          <label>{labels.template}
            <select name="templateId" value={templateId} onChange={(e) => setTemplate(e.target.value)}>
              {templates.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          {projects.length > 0 && (
            <fieldset>
              <legend>{labels.targets}</legend>
              {projects.map((p) => (
                <label key={p.id} className="inline"><input type="checkbox" name="targetIds" value={p.id} checked={picked.has(p.id)} onChange={() => toggle(p.id)} /> {p.name}</label>
              ))}
              <button type="button" className="link" onClick={() => setPicked(new Set(projects.map((p) => p.id)))}>{labels.selectAll}</button>
            </fieldset>
          )}
          <label>{labels.newProjects}<textarea name="newNames" rows={5} value={names} onChange={(e) => setNames(e.target.value)} /></label>
          <div className="row">
            <label>{labels.startDate}<input type="date" name="startDate" required value={start} onChange={(e) => setStart(e.target.value)} /></label>
            <label>{labels.endDate}<input type="date" name="endDate" required value={end} min={start || undefined} onChange={(e) => setEnd(e.target.value)} /></label>
          </div>
          <WorkDays key={tpl.id} locale={locale} legend={labels.workDays} selected={tpl.workDays} />
          <label>{labels.holidays}<input name="holidays" value={holidays} placeholder="2026-12-25, 2027-01-01" onChange={(e) => setHolidays(e.target.value)} /><small className="muted">{labels.holidaysHelp}</small></label>
          {projects.length > 0 && <label className="inline"><input type="checkbox" name="again" /> {labels.applyAgain}</label>}
          {state.error && <p role="alert" className="error">{labels[state.error]}</p>}
          <div className="row">
            <button type="submit" disabled={pending || (picked.size === 0 && names.trim() === "")}>{labels.assign}</button>
          </div>
        </form>
      )}
    </div>
  );
}
