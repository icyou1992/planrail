const NAMES = { en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"], ko: ["일", "월", "화", "수", "목", "금", "토"] };

export function WorkDays({ locale, legend, selected }: { locale: "en" | "ko"; legend: string; selected: number[] }) {
  return (
    <fieldset className="row">
      <legend>{legend}</legend>
      {[1, 2, 3, 4, 5, 6, 0].map((d) => (
        <label key={d} className="inline">
          <input type="checkbox" name="workDays" value={d} defaultChecked={selected.includes(d)} /> {NAMES[locale][d]}
        </label>
      ))}
    </fieldset>
  );
}
