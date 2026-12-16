// NCNU course registration guide, updated afternoon timetable.
const ncnuPeriods = [
  ["x", "06:10", "07:00"], ["y", "07:10", "08:00"],
  ["a", "08:10", "09:00"], ["b", "09:10", "10:00"],
  ["c", "10:10", "11:00"], ["d", "11:10", "12:00"], ["z", "12:10", "13:00"],
  ["e", "13:30", "14:20"], ["f", "14:30", "15:20"],
  ["g", "15:30", "16:20"], ["h", "16:30", "17:20"],
  ["i", "17:30", "18:20"], ["j", "18:30", "19:20"], ["k", "19:30", "20:20"],
  ["l", "20:30", "21:20"], ["m", "21:30", "22:20"],
].map(([code, start, end]) => ({code, start, end}));

function createPeriodPicker(form) {
  const root = form.querySelector("[data-period-picker]");
  root.innerHTML = `
    <div class="suite-period-fields">
      <label><span>開始節次</span><select data-period-start required></select></label>
      <label><span>結束節次</span><select data-period-end required></select></label>
    </div>
    <p class="suite-period-summary" aria-live="polite">
      <span data-period-label></span> <span data-period-range></span>
    </p>`;
  const start = root.querySelector("[data-period-start]");
  const end = root.querySelector("[data-period-end]");
  const label = root.querySelector("[data-period-label]");
  const range = root.querySelector("[data-period-range]");
  let legacy = null;

  for (const select of [start, end]) {
    select.add(new Option("請選擇節次", ""));
    for (const period of ncnuPeriods) {
      select.add(suiteI18n.localized(new Option("", period.code), language => language === "en"
        ? `Period ${period.code} (${period.start}–${period.end})`
        : `${period.code} 節（${period.start}–${period.end}）`));
    }
  }
  const period = select => ncnuPeriods.find(p => p.code === select.value);
  const match = (value, part) => ncnuPeriods.find(p => {
    const normalized = value?.match(/^(\d{2}:\d{2})(?::00(?:\.0+)?)?$/);
    return normalized?.[1] === p[part];
  });

  function values() {
    if (legacy) return legacy;
    const a = period(start), b = period(end);
    return a && b && a.start < b.end ? {start_time: a.start, end_time: b.end} : null;
  }

  const displayTime = value => value.endsWith(":00") && value.length === 8 ? value.slice(0, 5) : value;

  function render() {
    const a = period(start), b = period(end);
    const reversed = a && b && a.start >= b.end;
    end.setCustomValidity(!legacy && reversed ? suiteI18n.text("結束節次不能早於開始節次。") : "");
    const times = values();
    label.textContent = legacy ? "原時間（未對應節次）" :
      reversed ? "結束節次不能早於開始節次。" :
      times ? "實際起訖時間" : "請選擇開始與結束節次。";
    range.textContent = times ? `${displayTime(times.start_time)}–${displayTime(times.end_time)}` : "";
  }

  // Keep an unmatched legacy interval intact until the user selects a period.
  function reset(record = null) {
    const a = match(record?.start_time, "start");
    const b = match(record?.end_time, "end");
    start.value = a?.code ?? "";
    end.value = b?.code ?? "";
    legacy = record && (!a || !b) ? {start_time: record.start_time, end_time: record.end_time} : null;
    start.required = end.required = !legacy;
    render();
  }

  root.addEventListener("change", () => {
    legacy = null;
    start.required = end.required = true;
    render();
    form.dispatchEvent(new Event("period-change"));
  });
  document.addEventListener("suite-language-change", render);
  reset();
  return {reset, values};
}
